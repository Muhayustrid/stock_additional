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
	for (const filename of ["core.js", "scanner.js", "transaction.js"]) {
		const source = fs.readFileSync(path.join(ASSET_ROOT, filename), "utf8");
		vm.runInContext(source, context, { filename });
	}
	return context;
}

function resolved(overrides = {}) {
	return {
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		uom: "Pack",
		stock_uom: "Pcs",
		conversion_factor: 12,
		source: "warehouse",
		must_be_whole_number: true,
		...overrides,
	};
}

function installFormatter(context, precision = 3) {
	context.frappe.get_precision = () => precision;
	context.frappe.format = (value, df, options = {}) => {
		assert.equal(df.fieldtype, "Float");
		assert.equal(df.precision, precision);
		const digits = options.always_show_decimals ? precision : 0;
		return Number(value).toLocaleString("en-US", {
			minimumFractionDigits: digits,
			maximumFractionDigits: precision,
		});
	};
}

test("new transaction rows are eligible only when unlinked and unserialized", () => {
	const { shouldApply } = loadOperationalUOM().stock_additional.operational_uom;

	assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1" }), true);
	assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1", so_detail: "SOI-1" }), false);
	assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1", has_serial_no: 1 }), false);
	assert.equal(shouldApply({ __islocal: false, item_code: "ITEM-1" }), false);
});

test("every mapped source field prevents an operational default", () => {
	const { SOURCE_FIELDS, shouldApply } = loadOperationalUOM().stock_additional.operational_uom;
	const expected = [
		"prevdoc_docname", "quotation_item", "supplier_quotation_item",
		"material_request_item", "sales_order_item", "so_detail", "si_detail",
		"dn_detail", "purchase_order_item", "purchase_receipt_item",
		"purchase_invoice_item", "po_detail", "pr_detail", "scio_detail",
		"ste_detail", "sco_rm_detail", "reference_name",
		"subcontracting_order_item", "request_for_quotation_item", "delivery_note_item",
	];
	assert.deepEqual([...SOURCE_FIELDS], expected);
	for (const field of expected) {
		assert.equal(shouldApply({ __islocal: true, item_code: "ITEM-1", [field]: "LINK-1" }), false, field);
	}
});

test("warehouse resolution uses Stock Entry source first and normal fallback fields", () => {
	const { rowWarehouse } = loadOperationalUOM().stock_additional.operational_uom;
	const stockEntry = { doctype: "Stock Entry Detail", s_warehouse: "Source - C", t_warehouse: "Target - C" };
	assert.equal(rowWarehouse({ doctype: "Stock Entry Detail", s_warehouse: "Source - C", t_warehouse: "Target - C" }, { doc: { doctype: "Stock Entry" } }), "Source - C");
	assert.equal(rowWarehouse({ doctype: "Stock Entry Detail", t_warehouse: "Target - C" }, { doc: { doctype: "Stock Entry" } }), "Target - C");
	assert.equal(rowWarehouse(stockEntry, { doc: { doctype: "Sales Invoice", set_warehouse: "Parent - C" } }), "Source - C");
	assert.equal(rowWarehouse({ warehouse: "Row - C" }, { doc: { doctype: "Sales Invoice", set_warehouse: "Parent - C" } }), "Row - C");
	assert.equal(rowWarehouse({}, { doc: { doctype: "Sales Invoice", set_warehouse: "Parent - C" } }), "Parent - C");
});

test("operational display matches the Python vectors at Frappe precision three", () => {
	const context = loadOperationalUOM();
	installFormatter(context, 3);
	const { formatOperationalQty } = context.stock_additional.operational_uom;
	assert.equal(formatOperationalQty(0, resolved()), "0 Pack (0 Pcs)");
	assert.equal(formatOperationalQty(24, resolved()), "2 Pack (24 Pcs)");
	assert.equal(formatOperationalQty(25, resolved()), "2 Pack + 1 Pcs (25 Pcs)");
	assert.equal(
		formatOperationalQty(2500, resolved({ uom: "Kg", stock_uom: "Gram", conversion_factor: 1000, must_be_whole_number: false })),
		"2.500 Kg (2,500 Gram)",
	);
	assert.equal(formatOperationalQty(-25, resolved()), "-2.083 Pack (-25 Pcs)");
	assert.equal(
		formatOperationalQty(25, resolved({ uom: "Pcs", stock_uom: "Pcs", conversion_factor: 1, must_be_whole_number: false })),
		"25 Pcs (25 Pcs)",
	);
});

test("operational display honors the actual Frappe quantity precision", () => {
	const context = loadOperationalUOM();
	installFormatter(context, 2);
	const { formatOperationalQty } = context.stock_additional.operational_uom;
	assert.equal(
		formatOperationalQty(2500, resolved({ uom: "Kg", stock_uom: "Gram", conversion_factor: 1000, must_be_whole_number: false })),
		"2.50 Kg (2,500 Gram)",
	);
});

test("applyDefault resolves the row and sets only operational fields once", async () => {
	const context = loadOperationalUOM();
	const calls = [];
	const row = {
		name: "ROW-1",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		qty: 1,
		conversion_factor: 1,
		stock_qty: 1,
	};
	context.frappe.xcall = async (method, args) => {
		calls.push({ method, args });
		return resolved();
	};
	context.frappe.model = {
		set_value: (doctype, name, values) => {
			calls.push({ doctype, name, values });
			Object.assign(row, values);
			return Promise.resolve();
		},
	};

	await context.stock_additional.operational_uom.applyDefault({ doc: { doctype: "Sales Invoice" } }, row);
	assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
		{
			method: "stock_additional.api.get_operational_uom",
			args: { item_code: "ITEM-1", warehouse: "Stores - C" },
		},
		{
			doctype: "Sales Invoice Item",
			name: "ROW-1",
			values: { uom: "Pack", conversion_factor: 12, qty: 1 / 12 },
		},
	]);
	assert.equal(context.stock_additional.operational_uom.automaticRows.has("ROW-1"), true);
});

test("warehouse changes preserve physical stock quantity while re-resolving automatic rows", async () => {
	const context = loadOperationalUOM();
	const row = {
		name: "ROW-1",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Boxes - C",
		uom: "Pack",
		conversion_factor: 12,
		qty: 4,
		stock_qty: 48,
	};
	const calls = [];
	context.frappe.xcall = async (_method, args) => {
		calls.push(args);
		return resolved({ warehouse: "Boxes - C", uom: "Box", conversion_factor: 24 });
	};
	context.frappe.model = {
		set_value: (_doctype, _name, values) => {
			calls.push(values);
			Object.assign(row, values);
			return Promise.resolve();
		},
	};
	const state = context.stock_additional.operational_uom;
	state.markAutomatic(row);

	await state.handleWarehouseChange({ doc: { doctype: "Sales Invoice" } }, row);
	assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
		{ item_code: "ITEM-1", warehouse: "Boxes - C" },
		{ uom: "Box", conversion_factor: 24, qty: 2 },
	]);
	assert.equal(row.stock_qty, 48);
});

test("Stock Entry warehouse changes preserve transfer quantity", async () => {
	const context = loadOperationalUOM();
	const row = {
		name: "ROW-1",
		doctype: "Stock Entry Detail",
		__islocal: true,
		item_code: "ITEM-1",
		s_warehouse: "Source - C",
		t_warehouse: "Target - C",
		uom: "Pack",
		conversion_factor: 12,
		qty: 4,
		transfer_qty: 48,
	};
	context.frappe.xcall = async () => resolved({ uom: "Box", conversion_factor: 24 });
	const values = [];
	context.frappe.model = {
		set_value: (_doctype, _name, next) => {
			values.push(next);
			Object.assign(row, next);
			return Promise.resolve();
		},
	};
	const state = context.stock_additional.operational_uom;
	state.markAutomatic(row);
	await state.handleWarehouseChange({ doc: { doctype: "Stock Entry" } }, row);
	assert.deepEqual(JSON.parse(JSON.stringify(values)), [{ uom: "Box", conversion_factor: 24, qty: 2 }]);
	assert.equal(row.transfer_qty, 48);
});

test("automatic and explicit markers transition without writing to rows", async () => {
	const context = loadOperationalUOM();
	const state = context.stock_additional.operational_uom;
	const row = { name: "ROW-1", uom: "Pack" };
	state.markAutomatic(row);
	assert.equal(state.automaticRows.has("ROW-1"), true);
	assert.equal(Object.keys(row).includes("automatic"), false);
	state.markExplicit(row);
	assert.equal(state.explicitRows.has("ROW-1"), true);
	assert.equal(state.automaticRows.has("ROW-1"), false);

	context.frappe.after_server_call = async () => {};
	const frm = { doc: { doctype: "Sales Invoice" } };
	frm.cscript = {
		uom() {
			return Promise.resolve();
		},
	};
	state.install_transaction_adapter(frm);
	row.__islocal = true;
	row.item_code = "ITEM-1";
	frm.cscript.uom(frm.doc, "Sales Invoice Item", row.name);
	assert.equal(state.automaticRows.has("ROW-1"), false);
});

test("item_code wrapper preserves context, waits for the server, then applies the default", async () => {
	const context = loadOperationalUOM();
	const events = [];
	const row = {
		name: "ROW-1",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		qty: 1,
		stock_qty: 1,
		conversion_factor: 1,
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] }, cscript: {} };
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((candidate) => candidate.name === name);
	context.frappe.after_server_call = async () => events.push("after_server_call");
	context.frappe.xcall = async () => {
		events.push("xcall");
		return resolved();
	};
	context.frappe.model = {
		set_value: (_doctype, _name, values) => {
			events.push("set_value");
			Object.assign(row, values);
			return Promise.resolve();
		},
	};
	const originalThis = { controller: true };
	frm.cscript.item_code = function (doc, cdt, cdn) {
		assert.equal(this, originalThis);
		assert.deepEqual([doc, cdt, cdn], [frm.doc, "Sales Invoice Item", "ROW-1"]);
		events.push("original");
		return Promise.resolve();
	};
	const state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);

	await frm.cscript.item_code.apply(originalThis, [frm.doc, "Sales Invoice Item", "ROW-1"]);
	assert.deepEqual(events, ["original", "after_server_call", "xcall", "set_value"]);
	assert.equal(state.automaticRows.has("ROW-1"), true);
});

test("item_code wrapper preserves barcode and pending explicit UOM choices", async () => {
	const context = loadOperationalUOM();
	const rows = [
		{
			name: "ROW-BARCODE",
			doctype: "Sales Invoice Item",
			__islocal: true,
			item_code: "ITEM-1",
			uom: "Barcode Box",
		},
		{
			name: "ROW-PENDING",
			doctype: "Sales Invoice Item",
			__islocal: true,
			item_code: "ITEM-2",
			uom: "POS Box",
		},
	];
	const frm = { doc: { doctype: "Sales Invoice", items: rows }, cscript: { item_code: () => undefined } };
	context.frappe.get_doc = (_doctype, name) => rows.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () => {
		throw new Error("explicit UOM must not resolve");
	};
	context.frappe.model = { set_value: () => { throw new Error("explicit UOM must not set"); } };
	const state = context.stock_additional.operational_uom;
	state.markExplicit(rows[0]);
	state.pendingExplicitItemCodes.add("ITEM-2");
	state.install_transaction_adapter(frm);

	await frm.cscript.item_code(frm.doc, "Sales Invoice Item", "ROW-BARCODE");
	await frm.cscript.item_code(frm.doc, "Sales Invoice Item", "ROW-PENDING");
	assert.equal(rows[0].uom, "Barcode Box");
	assert.equal(rows[1].uom, "POS Box");
	assert.equal(state.explicitRows.has("ROW-BARCODE"), true);
	assert.equal(state.explicitRows.has("ROW-PENDING"), true);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-2"), false);
});

test("item_code wrapper rechecks linked and serialized rows after core details", async () => {
	const context = loadOperationalUOM();
	const rows = [
		{ name: "ROW-LINKED", doctype: "Sales Invoice Item", __islocal: true, item_code: "ITEM-1" },
		{ name: "ROW-SERIAL", doctype: "Sales Invoice Item", __islocal: true, item_code: "ITEM-2" },
	];
	const frm = { doc: { doctype: "Sales Invoice", items: rows }, cscript: {} };
	context.frappe.get_doc = (_doctype, name) => rows.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () => { throw new Error("ineligible row must not resolve"); };
	context.frappe.model = { set_value: () => { throw new Error("ineligible row must not set"); } };
	frm.cscript.item_code = function (_doc, _cdt, cdn) {
		const row = rows.find((candidate) => candidate.name === cdn);
		if (cdn === "ROW-LINKED") row.so_detail = "SOI-1";
		if (cdn === "ROW-SERIAL") row.has_serial_no = 1;
	};
	const state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);
	await frm.cscript.item_code(frm.doc, "Sales Invoice Item", "ROW-LINKED");
	await frm.cscript.item_code(frm.doc, "Sales Invoice Item", "ROW-SERIAL");
	assert.equal(state.automaticRows.has("ROW-LINKED"), false);
	assert.equal(state.automaticRows.has("ROW-SERIAL"), false);
});

test("applying guard keeps an automatic row automatic, while a user UOM clears it", async () => {
	const context = loadOperationalUOM();
	const row = {
		name: "ROW-1",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		qty: 1,
		stock_qty: 1,
		conversion_factor: 1,
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] }, cscript: {} };
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((candidate) => candidate.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () => resolved();
	frm.cscript.uom = () => undefined;
	context.frappe.model = {
		set_value: (_doctype, _name, values) => {
			Object.assign(row, values);
			return frm.cscript.uom(frm.doc, "Sales Invoice Item", row.name);
		},
	};
	const state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);
	await state.applyDefault(frm, row);
	assert.equal(state.automaticRows.has("ROW-1"), true);
	assert.equal(state.explicitRows.has("ROW-1"), false);

	row.uom = "Manual Box";
	await frm.cscript.uom(frm.doc, "Sales Invoice Item", row.name);
	assert.equal(state.automaticRows.has("ROW-1"), false);
	assert.equal(state.explicitRows.has("ROW-1"), true);
});

test("warehouse resolution errors do not set row values", async () => {
	const context = loadOperationalUOM();
	const row = {
		name: "ROW-1",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Bad - C",
		uom: "Pack",
		conversion_factor: 12,
		qty: 4,
		stock_qty: 48,
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] }, cscript: { warehouse: () => undefined } };
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((candidate) => candidate.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () => { throw new Error("invalid UOM"); };
	let setCalls = 0;
	context.frappe.model = { set_value: () => { setCalls += 1; } };
	const state = context.stock_additional.operational_uom;
	state.markAutomatic(row);
	state.install_transaction_adapter(frm);

	await assert.rejects(frm.cscript.warehouse(frm.doc, "Sales Invoice Item", row.name), /invalid UOM/);
	assert.equal(setCalls, 0);
	assert.deepEqual(
		{ uom: row.uom, conversion_factor: row.conversion_factor, qty: row.qty, stock_qty: row.stock_qty },
		{ uom: "Pack", conversion_factor: 12, qty: 4, stock_qty: 48 },
	);
});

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
