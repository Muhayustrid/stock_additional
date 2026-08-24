const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const ASSET_ROOT = path.resolve(__dirname, "../../public/js/operational_uom");

function loadOperationalUOM({ scannerClass } = {}) {
	const context = {
		console,
		Map,
		Promise,
		Set,
		Symbol,
		WeakMap,
		clearTimeout,
		setTimeout,
	};

	context.frappe = {
		provide(name) {
			let target = context;
			for (const part of name.split(".")) {
				target[part] ??= {};
				target = target[part];
			}
			return target;
		},
	};
	context.erpnext = { utils: {} };
	if (scannerClass) {
		context.erpnext.utils.BarcodeScanner = scannerClass;
	}

	vm.createContext(context);
	for (const filename of ["core.js", "scanner.js"]) {
		const source = fs.readFileSync(path.join(ASSET_ROOT, filename), "utf8");
		vm.runInContext(source, context, { filename });
	}
	return context;
}

test("scanner context prefers last scanned, row, then parent warehouse", () => {
	const context = loadOperationalUOM({
		scannerClass: class BarcodeScanner {},
	});
	const openRow = { name: "ROW-1", warehouse: "Row Warehouse - C" };
	const frm = {
		doc: {
			doctype: "Stock Entry",
			items: [openRow],
			last_scanned_warehouse: "Last Scanned - C",
			set_warehouse: "Parent Warehouse - C",
		},
		fields_dict: {
			items: {
				grid: {
					grid_rows: [{ doc: openRow }],
				},
			},
		},
	};
	const scanner = {
		frm,
		items_table_name: "items",
		get_warehouse_field: () => "warehouse",
	};
	const { contextWarehouse } = context.stock_additional.operational_uom;

	assert.equal(contextWarehouse(frm, scanner), "Last Scanned - C");
	frm.doc.last_scanned_warehouse = null;
	assert.equal(contextWarehouse(frm, scanner), "Row Warehouse - C");
	delete openRow.warehouse;
	assert.equal(contextWarehouse(frm, scanner), "Parent Warehouse - C");
});

test("barcode UOM is marked before the original row handler runs", async () => {
	let explicitSeenByOriginal = false;
	let defaultMutatedRow = false;
	let rowNumber = 0;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = { name: `ROW-${++rowNumber}`, uom: "Stock UOM" };
			this.set_barcode_uom(row, data.uom);
			return row;
		}

		set_barcode_uom(row, uom) {
			const state = context.stock_additional.operational_uom;
			explicitSeenByOriginal = state.explicitRows.has(row.name);
			if (!explicitSeenByOriginal) {
				defaultMutatedRow = true;
				row.uom = "Operational Default";
				return;
			}
			row.uom = uom;
		}
	};
	const context = loadOperationalUOM({ scannerClass });
	const frm = { doc: { doctype: "Sales Invoice", set_warehouse: "Stores - C" } };
	const state = context.stock_additional.operational_uom;
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	const barcodeRow = await scanner.update_table({ item_code: "ITEM-1", barcode: "ITEM-BARCODE", uom: "Box" });
	assert.equal(explicitSeenByOriginal, true);
	assert.equal(defaultMutatedRow, false);
	assert.equal(barcodeRow.uom, "Box");
	assert.equal(state.explicitRows.has(barcodeRow.name), true);

	const batchRow = await scanner.update_table({ item_code: "ITEM-1", batch_no: "BATCH-1", uom: "Carton" });
	assert.equal(batchRow.uom, "Operational Default");
	assert.equal(state.automaticRows.has(batchRow.name), true);
});
