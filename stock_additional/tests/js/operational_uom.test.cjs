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
	const backgroundRow = { name: "ROW-2", warehouse: "Background Warehouse - C" };
	const frm = {
		doc: {
			doctype: "Stock Entry",
			items: [backgroundRow, openRow],
			last_scanned_warehouse: "Last Scanned - C",
			set_warehouse: "Parent Warehouse - C",
		},
		fields_dict: {
			items: {
				grid: {
					get_selected_children: () => [openRow],
					grid_rows: [{ doc: backgroundRow }, { doc: openRow }],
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
			const row = {
				name: `ROW-${++rowNumber}`,
				uom: "Stock UOM",
				barcode: data.barcode,
				batch_no: data.batch_no,
			};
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

test("overlapping scans keep barcode and batch markers on their own rows", async () => {
	const deferred = [];
	let rowNumber = 0;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: `ROW-${++rowNumber}`,
				barcode: data.barcode,
				batch_no: data.batch_no,
			};
			return new Promise((resolve) => {
				deferred.push(() => {
					this.set_barcode_uom(row, data.uom);
					resolve(row);
				});
			});
		}

		set_barcode_uom() {}
	};
	const context = loadOperationalUOM({ scannerClass });
	const frm = { doc: { doctype: "Sales Invoice", set_warehouse: "Stores - C" } };
	context.stock_additional.operational_uom.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	const barcodeScan = scanner.update_table({ item_code: "ITEM-1", barcode: "ITEM-BARCODE", uom: "Box" });
	const batchScan = scanner.update_table({ item_code: "ITEM-1", batch_no: "BATCH-1", uom: "Carton" });
	assert.equal(deferred.length, 2);

	deferred[1]();
	const batchRow = await batchScan;
	deferred[0]();
	const barcodeRow = await barcodeScan;

	const state = context.stock_additional.operational_uom;
	assert.equal(state.automaticRows.has(batchRow.name), true);
	assert.equal(state.explicitRows.has(batchRow.name), false);
	assert.equal(state.explicitRows.has(barcodeRow.name), true);
	assert.equal(state.automaticRows.has(barcodeRow.name), false);
});

test("scan_api_call preserves core context and injects the selected warehouse", async () => {
	const calls = [];
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		get_warehouse_field() {
			return "warehouse";
		}

		scan_api_call(input, callback) {
			return this.frm.frappe
				.call({
					method: "core.scan",
					args: {
						search_value: input,
						ctx: {
							set_warehouse: "Core Parent - C",
							company: "Company - C",
							keep_me: "intact",
						},
					},
				})
				.then(callback);
		}
	};
	const context = loadOperationalUOM({ scannerClass });
	context.frappe.call = (options) => {
		calls.push(options);
		return Promise.resolve({ message: {} });
	};
	const openRow = { name: "ROW-1", warehouse: "Row Warehouse - C" };
	const frm = {
		doc: {
			doctype: "Sales Invoice",
			last_scanned_warehouse: "Last Scanned - C",
			set_warehouse: "Parent Warehouse - C",
		},
		fields_dict: {
			items: {
				grid: {
					get_selected_children: () => [openRow],
					grid_rows: [{ doc: { name: "ROW-2", warehouse: "Other Warehouse - C" } }, { doc: openRow }],
				},
			},
		},
	};
	frm.frappe = context.frappe;
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	await scanner.scan_api_call("CODE-1", () => {});
	frm.doc.last_scanned_warehouse = null;
	await scanner.scan_api_call("CODE-2", () => {});
	delete openRow.warehouse;
	await scanner.scan_api_call("CODE-3", () => {});

	assert.equal(calls.length, 3);
	assert.deepEqual(
		calls.map((call) => JSON.parse(JSON.stringify(call.args.ctx))),
		[
			{
				set_warehouse: "Core Parent - C",
				company: "Company - C",
				keep_me: "intact",
				operational_warehouse: "Last Scanned - C",
				operational_doctype: "Sales Invoice",
			},
			{
				set_warehouse: "Core Parent - C",
				company: "Company - C",
				keep_me: "intact",
				operational_warehouse: "Row Warehouse - C",
				operational_doctype: "Sales Invoice",
			},
			{
				set_warehouse: "Core Parent - C",
				company: "Company - C",
				keep_me: "intact",
				operational_warehouse: "Parent Warehouse - C",
				operational_doctype: "Sales Invoice",
			},
		],
	);
});
