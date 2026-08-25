const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const ASSET_ROOT = path.resolve(__dirname, "../../public/js/operational_uom");

function loadBatchAdapter() {
	const calls = [];
	const handlers = {};
	const sections = [];
	const context = {
		console,
		Map,
		Promise,
		Set,
		Symbol,
		WeakMap,
	};

	context.__ = (text) => text;
	context.frappe = {
		utils: {
			escape_html: (text) => String(text).replace(/[&<>"']/g, (character) => ({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&#39;",
			}[character])),
		},
		ui: {
			form: {
				on(doctype, events) {
					handlers[doctype] = events;
				},
			},
		},
		call(options) {
			calls.push(options);
		},
	};
	context.$ = (html) => {
		const node = {
			html,
			appendTo(target) {
				target.nodes.push(node);
				return node;
			},
			append(content) {
				node.html += content;
				return node;
			},
		};
		return node;
	};

	const source = fs.readFileSync(path.join(ASSET_ROOT, "batch.js"), "utf8");
	vm.createContext(context);
	vm.runInContext(source, context, { filename: "batch.js" });

	function form() {
		return {
			doc: { name: "BATCH-1" },
			is_new: () => false,
			dashboard: {
				add_section(id, title) {
					const section = { id, title, nodes: [] };
					sections.push(section);
					return section;
				},
				show() {},
			},
		};
	}

	return { calls, form, handlers, sections };
}

function batchMessage(label, warehouse = "Warehouse - C") {
	return {
		item_code: "ITEM-1",
		total: {
			stock_qty: 24,
			stock_uom: "Pcs",
			operational_qty: 2,
			operational_uom: "Pack",
			display: `${label} 2 Pack (24 Pcs)`,
		},
		warehouses: [
			{
				warehouse,
				stock_qty: 24,
				stock_uom: "Pcs",
				operational_qty: 2,
				operational_uom: "Pack",
				display: `${label} 2 Pack (24 Pcs)`,
			},
		],
	};
}

test("Batch refresh skips new documents and calls the GET endpoint", () => {
	const adapter = loadBatchAdapter();
	const refresh = adapter.handlers.Batch.refresh;
	const newForm = adapter.form();
	newForm.is_new = () => true;
	refresh(newForm);
	assert.equal(adapter.calls.length, 0);

	refresh(adapter.form());
	assert.equal(adapter.calls.length, 1);
	assert.equal(adapter.calls[0].type, "GET");
	assert.equal(adapter.calls[0].method, "stock_additional.batch.get_operational_batch_balance");
});

test("Batch refresh renders only the latest response and escapes display text", () => {
	const adapter = loadBatchAdapter();
	const refresh = adapter.handlers.Batch.refresh;
	const form = adapter.form();
	refresh(form);
	refresh(form);
	assert.equal(adapter.calls.length, 2);

	adapter.calls[1].callback({ message: batchMessage("LATEST <safe>", "Warehouse <B> - C") });
	adapter.calls[0].callback({ message: batchMessage("STALE") });

	assert.equal(adapter.sections.length, 1);
	const rendered = adapter.sections[0].nodes.map((node) => node.html).join(" ");
	assert.match(rendered, /LATEST &lt;safe&gt;/);
	assert.match(rendered, /Warehouse &lt;B&gt; - C/);
	assert.doesNotMatch(rendered, /STALE/);
});

function loadOperationalUOM({
	scannerClass,
	selectorClass,
	stockReconciliation = false,
	pointOfSale = false,
	pointOfSalePage,
	posController,
	posItemSelector,
} = {}) {
	const formHandlers = {};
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
		meta: {
			has_field: () => true,
		},
		provide(name) {
			let target = context;
			for (const part of name.split(".")) {
				target[part] ??= {};
				target = target[part];
			}
			return target;
		},
	};
	if (stockReconciliation) {
		context.frappe.ui = {
			form: {
				on(doctype, events) {
					formHandlers[doctype] = events;
				},
			},
		};
	}
	context.erpnext = { utils: {} };
	if (scannerClass) {
		context.erpnext.utils.BarcodeScanner = scannerClass;
	}
	if (selectorClass) {
		context.erpnext.SerialBatchPackageSelector = selectorClass;
	}
	if (pointOfSale) {
		context.frappe.pages = {
			"point-of-sale": { on_page_load: pointOfSalePage || (() => undefined) },
		};
		context.frappe.require = (_asset, callback) => callback?.();
		context.erpnext.PointOfSale = { Controller: posController, ItemSelector: posItemSelector };
	}

	vm.createContext(context);
	const filenames = ["core.js", "scanner.js", "transaction.js"];
	if (selectorClass) filenames.push("selector.js");
	if (stockReconciliation) filenames.push("stock_reconciliation.js");
	if (pointOfSale) filenames.push("point_of_sale.js");
	for (const filename of filenames) {
		const source = fs.readFileSync(path.join(ASSET_ROOT, filename), "utf8");
		vm.runInContext(source, context, { filename });
	}
	context.__formHandlers = formHandlers;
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

function selectorFixture({ item, resolver, setValueBehavior, callbackAutoData = false } = {}) {
	let runtime;
	const coreCalls = [];
	const bundleCalls = [];
	const autoDataCalls = [];

	class Dialog {
		constructor(options) {
			this.options = options;
			this.fields = options.fields;
			this.values = {};
			this.fields_dict = {};
			for (const field of this.fields) {
				if (!field.fieldname) continue;
				this.fields_dict[field.fieldname] = {
					df: field,
					set_value: (value) => this.set_value(field.fieldname, value),
				};
				if (field.default !== undefined) this.values[field.fieldname] = field.default;
				if (field.fieldname === "entries") {
					field.data ||= [];
					this.values.entries = field.data;
					this.fields_dict.entries.grid = {
						refresh: () => undefined,
						set_value: (name, value, row) => {
							row[name] = value;
						},
					};
				}
			}
			this.$wrapper = { find: () => ({ css: () => undefined }) };
		}

		show() {}

		hide() {}

		get_value(name) {
			return this.values[name];
		}

		get_values() {
			return { ...this.values, entries: this.fields_dict.entries?.df.data || [] };
		}

		set_value(name, value) {
			this.values[name] = value;
			if (setValueBehavior) return setValueBehavior.call(this, name, value, this);
			return Promise.resolve(value);
		}
	}

	class CoreSelector {
		constructor(frm, selectorItem, callback) {
			this.frm = frm;
			this.item = selectorItem;
			this.qty = selectorItem.qty;
			this.callback = callback;
			this.make();
		}

		make() {
			coreCalls.push("make");
			this.dialog = new runtime.frappe.ui.Dialog({
				fields: this.get_dialog_fields(),
				primary_action: () => this.update_bundle_entries(),
			});
			this.dialog.show();
			const qty = this.item.is_rejected
				? this.item.rejected_qty
				: this.item.stock_qty || this.item.transfer_qty || this.item.qty;
			this.dialog.set_value("qty", Math.abs(qty));
			return "core-make";
		}

		get_dialog_fields() {
			return [
				{
					fieldtype: "Link",
					fieldname: "warehouse",
					default: this.item.is_rejected ? this.item.rejected_warehouse : this.item.warehouse,
					onchange: () => this.get_auto_data(),
				},
				...this.get_filter_fields(),
				{
					fieldname: "entries",
					fieldtype: "Table",
					data: [],
					fields: this.get_dialog_table_fields(),
				},
			];
		}

		get_filter_fields() {
			return [
				{ fieldtype: "Float", fieldname: "qty", onchange: () => this.get_auto_data() },
				{ fieldtype: "Select", fieldname: "based_on", default: "FIFO" },
			];
		}

		get_dialog_table_fields() {
			return [
				{ fieldtype: "Link", fieldname: "batch_no" },
				{ fieldtype: "Float", fieldname: "qty" },
			];
		}

		get_auto_data() {
			coreCalls.push("get_auto_data");
			if (callbackAutoData) {
				const values = this.dialog.get_values();
				return runtime.frappe.call({
					method:
						"erpnext.stock.doctype.serial_and_batch_bundle.serial_and_batch_bundle.get_auto_data",
					args: {
						item_code: this.item.item_code,
						warehouse: values.warehouse,
						qty: values.qty,
						based_on: values.based_on,
					},
					callback: (result) => {
						if (result.message) {
							this.dialog.fields_dict.entries.df.data = result.message;
							this.dialog.fields_dict.entries.grid.refresh();
						}
					},
				});
			}
			return Promise.resolve("auto-data");
		}

		get_batch_qty(batchNo, callback) {
			coreCalls.push(["get_batch_qty", batchNo]);
			callback(25);
			return "batch-qty";
		}

		set_data(data) {
			coreCalls.push(["set_data", data]);
			this.dialog.fields_dict.entries.df.data.push(...data);
			return "set-data";
		}

		update_bundle_entries() {
			const entries = this.dialog.get_values().entries;
			return runtime.frappe
				.call({
					method: "erpnext.stock.doctype.serial_and_batch_bundle.serial_and_batch_bundle.add_serial_batch_ledgers",
					args: { entries, child_row: this.item, warehouse: this.dialog.get_value("warehouse") },
				})
				.then((result) => {
					bundleCalls.push(result);
					return result;
				});
		}
	}

	const context = loadOperationalUOM({ selectorClass: CoreSelector });
	runtime = context;
	context.__ = (text) => text;
	context.flt = Number;
	context.frappe.ui = { Dialog };
	context.frappe.model = { set_value: () => Promise.resolve() };
	context.frappe.call = (options) => {
		if (callbackAutoData && options.method.endsWith(".get_auto_data")) {
			autoDataCalls.push(options);
			return undefined;
		}
		bundleCalls.push(options);
		return Promise.resolve({ message: { ok: true } });
	};
	context.frappe.xcall = async (method, args, type) => {
		coreCalls.push({ method, args, type });
		return resolver(args);
	};
	context.frappe.get_precision = () => 3;
	context.frappe.format = (value, _df, options = {}) => {
		const digits = options.always_show_decimals ? 3 : 0;
		return Number(value).toLocaleString("en-US", {
			minimumFractionDigits: digits,
			maximumFractionDigits: 3,
		});
	};

	const selectorItem = item || {
		item_code: "ITEM-1",
		uom: "Pack",
		stock_uom: "Pcs",
		conversion_factor: 12,
		qty: 2,
		stock_qty: 24,
		has_batch_no: true,
		has_serial_no: false,
		type_of_transaction: "Outward",
		warehouse: "Stores - C",
	};
	const selector = new context.erpnext.SerialBatchPackageSelector(
		{ doc: { doctype: "Delivery Note", company: "Company - C" } },
		selectorItem,
		() => undefined,
	);
	installFormatter(context);
	return { context, selector, coreCalls, bundleCalls, autoDataCalls, Dialog };
}
test("selector converts operational input while keeping bundle entries in Stock UOM", async () => {
	const entries = [{ batch_no: "BATCH-1", qty: 25 }];
	const fixture = selectorFixture({ resolver: () => resolved({ warehouse: "Stores - C" }) });
	const { context, selector, bundleCalls } = fixture;
	selector.dialog.fields_dict.entries.df.data.push(...entries);
	await Promise.resolve();

	const operationalField = selector.dialog.fields_dict.operational_qty.df;
	assert.equal(operationalField.hidden, undefined);
	await selector.dialog.set_value("operational_qty", 2.5);
	await operationalField.onchange.call(selector);
	assert.equal(selector.dialog.get_value("qty"), 30);
	assert.equal(selector.dialog.get_value("stock_qty_equivalent"), "30 Pcs");
	assert.equal(selector.item.uom, "Pack");
	assert.equal(selector.item.conversion_factor, 12);

	const tableFields = selector.dialog.fields_dict.entries.df.fields;
	assert.equal(tableFields.find((field) => field.fieldname === "operational_available_qty").read_only, 1);
	assert.equal(
		selector.dialog.fields_dict.entries.df.data[0].operational_available_qty,
		"2 Pack + 1 Pcs (25 Pcs)",
	);
	assert.equal(selector.dialog.fields_dict.entries.df.data[0].operational_uom, "Pack");
	assert.equal(selector.dialog.fields_dict.entries.df.data[0].qty, 25);

	await selector.dialog.options.primary_action();
	const bundleCall = bundleCalls.find((call) => call?.method?.endsWith("add_serial_batch_ledgers"));
	assert.equal(bundleCall.args.entries, selector.dialog.fields_dict.entries.df.data);
	assert.equal(bundleCall.args.entries[0].qty, 25);
});

test("selector availability resolver uses GET", async () => {
	const fixture = selectorFixture({ resolver: () => resolved() });
	await new Promise((resolve) => setImmediate(resolve));

	const resolverCalls = fixture.coreCalls.filter(
		(call) => call?.method === "stock_additional.api.get_operational_uom",
	);
	assert.deepEqual(
		resolverCalls.map((call) => call.type),
		["GET"],
	);
});

test("selector availability uses the current Warehouse UOM without changing row UOM", async () => {
	const pending = new Map();
	const fixture = selectorFixture({
		resolver: (args) => new Promise((resolve) => pending.set(args.warehouse, resolve)),
	});
	const { selector } = fixture;
	selector.dialog.fields_dict.entries.df.data.push({ batch_no: "BATCH-1", qty: 48 });
	const warehouseField = selector.dialog.fields_dict.warehouse.df;
	warehouseField.onchange.call(selector);
	await Promise.resolve();
	pending.get("Stores - C")({ warehouse: "Stores - C", uom: "Pack", stock_uom: "Pcs", conversion_factor: 12, must_be_whole_number: true });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(selector.dialog.fields_dict.entries.df.data[0].operational_uom, "Pack");

	await selector.dialog.set_value("warehouse", "Boxes - C");
	warehouseField.onchange.call(selector);
	await Promise.resolve();
	pending.get("Boxes - C")({ warehouse: "Boxes - C", uom: "Box", stock_uom: "Pcs", conversion_factor: 24, must_be_whole_number: true });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(selector.dialog.fields_dict.entries.df.data[0].operational_uom, "Box");
	assert.equal(selector.dialog.fields_dict.entries.df.data[0].operational_available_qty, "2 Box (48 Pcs)");
	assert.equal(selector.item.uom, "Pack");
	assert.equal(selector.item.conversion_factor, 12);
});

test("selector blocks confirmation after resolver failure until an explicit retry succeeds", async () => {
	let attempts = 0;
	let resolveRetry;
	const fixture = selectorFixture({
		resolver: () => {
			attempts += 1;
			if (attempts === 1) return Promise.reject(new Error("resolver unavailable"));
			return new Promise((resolve) => {
				resolveRetry = resolve;
			});
		},
	});
	const { selector, bundleCalls } = fixture;
	selector.dialog.fields_dict.entries.df.data.push({ batch_no: "BATCH-1", qty: 12 });
	await new Promise((resolve) => setImmediate(resolve));

	await assert.rejects(selector.dialog.options.primary_action(), /resolver unavailable/);
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);

	const retry = selector.dialog.fields_dict.warehouse.df.onchange.call(selector);
	await Promise.resolve();
	const confirmDuringRetry = selector.dialog.options.primary_action();
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);

	resolveRetry(resolved());
	await retry;
	await confirmDuringRetry;
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		true,
	);
});

test("selector treats an invalid resolver response as not ready and recovers on retry", async () => {
	let attempts = 0;
	const fixture = selectorFixture({
		resolver: () => {
			attempts += 1;
			return attempts === 1
				? resolved({ uom: "Pack", conversion_factor: 0 })
				: resolved();
		},
	});
	const { selector, bundleCalls } = fixture;
	selector.dialog.fields_dict.entries.df.data.push({ batch_no: "BATCH-1", qty: 12 });
	await new Promise((resolve) => setImmediate(resolve));

	await assert.rejects(
		selector.dialog.options.primary_action(),
		/Operational UOM resolution is invalid/,
	);
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);

	await selector.dialog.fields_dict.warehouse.df.onchange.call(selector);
	await selector.dialog.options.primary_action();
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		true,
	);
});

test("selector rejects zero, negative, and nonfinite operational quantities before mutation", async () => {
	const fixture = selectorFixture({ resolver: () => resolved() });
	const { selector, bundleCalls } = fixture;
	const entries = [{ batch_no: "BATCH-1", qty: 12 }];
	selector.dialog.fields_dict.entries.df.data.push(...entries);
	await new Promise((resolve) => setImmediate(resolve));

	for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
		await selector.dialog.set_value("operational_qty", invalid);
		assert.throws(
			() => selector.dialog.fields_dict.operational_qty.df.onchange.call(selector),
			/Operational quantity must be positive/,
		);
		assert.equal(selector.dialog.get_value("qty"), 24);
		assert.deepEqual(selector.dialog.fields_dict.entries.df.data, entries);
		await assert.rejects(
			selector.dialog.options.primary_action(),
			/Operational quantity must be positive/,
		);
	}

	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);
});

test("rejected selector initialization uses rejected_qty instead of other quantity fields", async () => {
	const fixture = selectorFixture({
		item: {
			item_code: "REJECTED-1",
			uom: "Pack",
			stock_uom: "Pcs",
			conversion_factor: 12,
			qty: 2,
			stock_qty: 24,
			transfer_qty: 48,
			rejected_qty: 36,
			is_rejected: true,
			rejected_warehouse: "Rejected - C",
			warehouse: "Accepted - C",
			has_batch_no: true,
			has_serial_no: false,
			type_of_transaction: "Outward",
		},
		resolver: () => resolved({ warehouse: "Rejected - C" }),
	});
	const { selector } = fixture;
	await new Promise((resolve) => setImmediate(resolve));

	assert.equal(selector.dialog.get_value("qty"), 36);
	assert.equal(selector.dialog.get_value("operational_qty"), 3);
});

test("primary action waits for deferred qty updates and dependent auto-fetch", async () => {
	const deferredQty = [];
	let gateOpen = false;
	const fixture = selectorFixture({
		resolver: () => resolved(),
		callbackAutoData: true,
		setValueBehavior(name, value) {
			if (gateOpen && name === "qty") {
				return new Promise((resolve) => deferredQty.push({ resolve, value }));
			}
			return Promise.resolve(value);
		},
	});
	const { selector, bundleCalls, autoDataCalls } = fixture;
	await new Promise((resolve) => setImmediate(resolve));
	selector.dialog.fields_dict.entries.df.data.push({ batch_no: "OLD", qty: 12 });
	gateOpen = true;
	await selector.dialog.set_value("operational_qty", 3);

	const confirm = selector.dialog.options.primary_action();
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);
	assert.equal(deferredQty.length, 1);

	deferredQty[0].resolve(36);
	selector.dialog.fields_dict.qty.df.onchange.call(selector);
	assert.equal(autoDataCalls.length, 1);
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);

	autoDataCalls[0].callback({ message: [{ batch_no: "LATEST", qty: 36 }] });
	await confirm;
	const bundleCall = bundleCalls.find((call) => call?.method?.endsWith("add_serial_batch_ledgers"));
	assert.deepEqual(bundleCall.args.entries, [
		{
			batch_no: "LATEST",
			qty: 36,
			operational_available_qty: "3 Pack (36 Pcs)",
			operational_uom: "Pack",
		},
	]);
});

test("callback auto-fetch ignores reverse-order stale warehouse responses", async () => {
	const fixture = selectorFixture({
		callbackAutoData: true,
		resolver: (args) =>
			resolved({
				warehouse: args.warehouse,
				uom: args.warehouse === "Boxes - C" ? "Box" : "Pack",
				conversion_factor: args.warehouse === "Boxes - C" ? 24 : 12,
			}),
	});
	const { selector, bundleCalls, autoDataCalls } = fixture;
	selector.dialog.fields_dict.entries.df.data.push({ batch_no: "INITIAL", qty: 12 });
	await new Promise((resolve) => setImmediate(resolve));

	const warehouseField = selector.dialog.fields_dict.warehouse.df;
	await selector.dialog.set_value("warehouse", "Stores - C");
	warehouseField.onchange.call(selector);
	await selector.dialog.set_value("warehouse", "Boxes - C");
	const latestRequest = warehouseField.onchange.call(selector);
	assert.equal(autoDataCalls.length, 2);

	const confirm = selector.dialog.options.primary_action();
	assert.equal(
		bundleCalls.some((call) => call?.method?.endsWith("add_serial_batch_ledgers")),
		false,
	);
	autoDataCalls[1].callback({ message: [{ batch_no: "LATEST", qty: 48 }] });
	autoDataCalls[0].callback({ message: [{ batch_no: "STALE", qty: 12 }] });
	await latestRequest;
	await confirm;

	assert.deepEqual(selector.dialog.fields_dict.entries.df.data, [
		{
			batch_no: "LATEST",
			qty: 48,
			operational_available_qty: "2 Box (48 Pcs)",
			operational_uom: "Box",
		},
	]);
	const bundleCall = bundleCalls.find((call) => call?.method?.endsWith("add_serial_batch_ledgers"));
	assert.deepEqual(bundleCall.args.entries, selector.dialog.fields_dict.entries.df.data);
});

test("serialized selector rows keep Stock UOM and hide operational controls", () => {
	const fixture = selectorFixture({
		item: {
			item_code: "SERIAL-1",
			uom: "Pcs",
			stock_uom: "Pcs",
			conversion_factor: 1,
			qty: 2,
			stock_qty: 2,
			has_batch_no: false,
			has_serial_no: true,
			type_of_transaction: "Outward",
			warehouse: "Stores - C",
		},
		resolver: () => resolved({ uom: "Box", conversion_factor: 24 }),
	});
	const fields = fixture.selector.dialog.fields;
	assert.equal(fields.some((field) => field.fieldname === "operational_qty"), false);
	assert.equal(fields.some((field) => field.fieldname === "operational_uom"), false);
	assert.equal(fields.some((field) => field.fieldname === "stock_qty_equivalent"), false);
	assert.equal(fixture.selector.dialog.get_value("qty"), 2);
});

function reconciliationFixture({
	resolution = resolved(),
	countResult,
	countError,
	dispatchQtyFromSetValue = false,
} = {}) {
	const context = loadOperationalUOM({ stockReconciliation: true });
	const dialogs = [];
	const xcalls = [];
	const setValues = [];
	const triggers = [];
	context.__ = (text, values = []) =>
		String(text).replace(/\{(\d+)\}/g, (_match, index) => String(values[index] ?? ""));

	class Dialog {
		constructor(options) {
			this.options = options;
			this.fields = options.fields;
			this.values = {};
			this.fields_dict = {};
			for (const field of this.fields) {
				this.fields_dict[field.fieldname] = { df: field };
				if (field.default !== undefined) this.values[field.fieldname] = field.default;
			}
			dialogs.push(this);
		}

		show() {
			this.visible = true;
		}

		hide() {
			this.visible = false;
		}

		get_value(fieldname) {
			return this.values[fieldname];
		}

		get_values() {
			return { ...this.values };
		}

		set_value(fieldname, value) {
			this.values[fieldname] = value;
			return Promise.resolve(value);
		}
	}

	context.frappe.ui.Dialog = Dialog;
	context.frappe.xcall = async (method, args, type) => {
		xcalls.push({ method, args, type });
		if (method.endsWith("get_operational_uom")) return resolution;
		if (countError) throw countError;
		return typeof countResult === "function" ? countResult(args) : countResult;
	};
	context.frappe.model = {
		async set_value(doctype, name, values) {
			setValues.push({ doctype, name, values });
			Object.assign(row, values);
			if (dispatchQtyFromSetValue && values.qty !== undefined) {
				await frm.script_manager.trigger("qty", doctype, name);
			}
		},
	};

	const wrapper = {
		handlers: {},
		on(event, handler) {
			(this.handlers[event] ||= []).push(handler);
			return this;
		},
		trigger(event, ...args) {
			return Promise.all((this.handlers[event] || []).map((handler) => handler({}, ...args)));
		},
	};
	context.$ = (value) => {
		if (value === wrapper) return wrapper;
		const button = {
			markup: value,
			handlers: {},
			on(event, handler) {
				this.handlers[event] = handler;
				return this;
			},
			appendTo(target) {
				target.appended ||= [];
				target.appended.push(this);
				return this;
			},
			trigger(event) {
				return this.handlers[event]?.();
			},
		};
		return button;
	};

	const row = {
		name: "ROW-1",
		doctype: "Stock Reconciliation Item",
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		qty: 7,
		docstatus: 0,
	};
	const rowWrapper = {
		appended: [],
		append(button) {
			this.appended.push(button);
			return this;
		},
		find() {
			return { length: this.appended.length };
		},
	};
	const gridRow = {
		doc: row,
		row: rowWrapper,
		grid: { is_editable: () => true },
	};
	const frm = {
		doc: { doctype: "Stock Reconciliation", docstatus: 0, items: [row] },
		wrapper,
		is_new: () => false,
		script_manager: {
			trigger: async (...args) => {
				triggers.push(args);
			},
		},
	};
	const refresh = context.__formHandlers["Stock Reconciliation"].refresh;
	refresh(frm);
	wrapper.trigger("grid-row-render", gridRow);

	return {
		context,
		dialogs,
		frm,
		gridRow,
		row,
		setValues,
		xcalls,
		triggers,
		button: rowWrapper.appended[0],
	};
}

test("Stock Reconciliation fractional count dialog has operational and read-only stock fields", async () => {
	const fixture = reconciliationFixture({
		resolution: resolved({ must_be_whole_number: false }),
		countResult: { stock_qty: 2.5, display: "2.500 Pack (2.5 Pcs)" },
	});
	await fixture.button.trigger("click");

	assert.match(fixture.button.markup, /Enter Operational Count/);
	assert.deepEqual(JSON.parse(JSON.stringify(fixture.dialogs[0].fields.map((field) => field.fieldname))), [
		"operational_qty",
		"stock_qty",
	]);
	assert.equal(fixture.dialogs[0].fields.find((field) => field.fieldname === "stock_qty").read_only, 1);
});

test("Stock Reconciliation whole-unit count dialog has full and loose fields", async () => {
	const fixture = reconciliationFixture({
		resolution: resolved({ must_be_whole_number: true }),
		countResult: { stock_qty: 25, display: "2 Pack + 1 Pcs (25 Pcs)" },
	});
	await fixture.button.trigger("click");

	assert.deepEqual(JSON.parse(JSON.stringify(fixture.dialogs[0].fields.map((field) => field.fieldname))), [
		"full_units",
		"loose_stock_qty",
		"stock_qty",
	]);
	assert.equal(fixture.dialogs[0].fields.find((field) => field.fieldname === "stock_qty").read_only, 1);
	assert.match(fixture.dialogs[0].fields.find((field) => field.fieldname === "loose_stock_qty").description, /12/);
});

test("Stock Reconciliation count rejection leaves the row unchanged", async () => {
	const fixture = reconciliationFixture({
		countError: new Error("invalid loose quantity"),
	});
	await fixture.button.trigger("click");
	fixture.dialogs[0].values.full_units = 2;
	fixture.dialogs[0].values.loose_stock_qty = 12;

	await assert.rejects(fixture.dialogs[0].options.primary_action(), /invalid loose quantity/);
	assert.deepEqual(fixture.setValues, []);
	assert.equal(fixture.row.qty, 7);
});

test("Stock Reconciliation resolver and count use GET before a failed count", async () => {
	const fixture = reconciliationFixture({
		countError: new Error("invalid loose quantity"),
	});
	await fixture.button.trigger("click");
	fixture.dialogs[0].values.full_units = 2;
	fixture.dialogs[0].values.loose_stock_qty = 12;

	await assert.rejects(fixture.dialogs[0].options.primary_action(), /invalid loose quantity/);
	assert.deepEqual(
		fixture.xcalls.map(({ method, type }) => ({ method, type })),
		[
			{ method: "stock_additional.api.get_operational_uom", type: "GET" },
			{ method: "stock_additional.api.get_operational_count", type: "GET" },
		],
	);
	assert.deepEqual(fixture.setValues, []);
	assert.equal(fixture.row.qty, 7);
});

test("Stock Reconciliation count writes only Stock UOM qty after success", async () => {
	const fixture = reconciliationFixture({
		countResult: { stock_qty: 25, display: "2 Pack + 1 Pcs (25 Pcs)" },
		dispatchQtyFromSetValue: true,
	});
	await fixture.button.trigger("click");
	fixture.dialogs[0].values.full_units = 2;
	fixture.dialogs[0].values.loose_stock_qty = 1;

	await fixture.dialogs[0].options.primary_action();
	assert.deepEqual(JSON.parse(JSON.stringify(fixture.setValues)), [
		{ doctype: "Stock Reconciliation Item", name: "ROW-1", values: { qty: 25 } },
	]);
	assert.deepEqual(JSON.parse(JSON.stringify(fixture.triggers)), [["qty", "Stock Reconciliation Item", "ROW-1"]]);
	assert.equal(fixture.row.qty, 25);
});

test("Stock Reconciliation count dispatches the standard qty handler once", async () => {
	const fixture = reconciliationFixture({
		countResult: { stock_qty: 25, display: "2 Pack + 1 Pcs (25 Pcs)" },
		dispatchQtyFromSetValue: true,
	});
	await fixture.button.trigger("click");
	fixture.dialogs[0].values.full_units = 2;
	fixture.dialogs[0].values.loose_stock_qty = 1;

	await fixture.dialogs[0].options.primary_action();
	assert.deepEqual(JSON.parse(JSON.stringify(fixture.triggers)), [["qty", "Stock Reconciliation Item", "ROW-1"]]);
});

test("Stock Reconciliation ignores a stale Warehouse while count is pending", async () => {
	let resolveCount;
	const fixture = reconciliationFixture({
		countResult: new Promise((resolve) => {
			resolveCount = resolve;
		}),
	});
	await fixture.button.trigger("click");
	fixture.dialogs[0].values.full_units = 2;
	fixture.dialogs[0].values.loose_stock_qty = 1;
	const primary = fixture.dialogs[0].options.primary_action();
	fixture.row.warehouse = "Other Warehouse - C";
	resolveCount({ stock_qty: 25, display: "2 Pack + 1 Pcs (25 Pcs)" });
	await primary;

	assert.deepEqual(fixture.setValues, []);
	assert.equal(fixture.row.qty, 7);
});

test("Stock Reconciliation ignores a stale Item while count is pending", async () => {
	let resolveCount;
	const fixture = reconciliationFixture({
		countResult: new Promise((resolve) => {
			resolveCount = resolve;
		}),
	});
	await fixture.button.trigger("click");
	fixture.dialogs[0].values.full_units = 2;
	fixture.dialogs[0].values.loose_stock_qty = 1;
	const primary = fixture.dialogs[0].options.primary_action();
	fixture.row.item_code = "OTHER-ITEM";
	resolveCount({ stock_qty: 25, display: "2 Pack + 1 Pcs (25 Pcs)" });
	await primary;

	assert.deepEqual(fixture.setValues, []);
	assert.equal(fixture.row.qty, 7);
});

test("Stock Reconciliation escapes UOM names in dialog descriptions", async () => {
	const escapeHtml = (value) =>
		String(value).replace(/[&<>"']/g, (character) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
		);
	const fixture = reconciliationFixture({
		resolution: resolved({
			uom: "Pack <img src=x onerror=alert(1)>",
			stock_uom: "Pcs <svg onload=alert(2)>",
		}),
		countResult: { stock_qty: 25, display: "safe" },
	});
	fixture.context.frappe.utils = { escape_html: escapeHtml };
	await fixture.button.trigger("click");

	const descriptions = fixture.dialogs[0].fields.map((field) => field.description || "").join(" ");
	assert.doesNotMatch(descriptions, /<img|<svg/);
	assert.match(descriptions, /&lt;img/);
	assert.match(descriptions, /&lt;svg/);
});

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
		qty: 12,
		conversion_factor: 1,
		stock_qty: 12,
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
			values: { uom: "Pack", conversion_factor: 12, qty: 1 },
		},
	]);
	assert.equal(context.stock_additional.operational_uom.automaticRows.has("ROW-1"), true);
});

test("transaction resolver uses GET and a failure leaves the row unchanged", async () => {
	const context = loadOperationalUOM();
	const calls = [];
	const row = {
		name: "ROW-GET-FAILURE",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		uom: "Pcs",
		conversion_factor: 1,
		qty: 7,
		stock_qty: 7,
	};
	context.frappe.xcall = async (method, args, type) => {
		calls.push({ method, args, type });
		throw new Error("resolver unavailable");
	};
	context.frappe.model = {
		set_value: () => {
			throw new Error("failed resolution must not mutate the row");
		},
	};

	await assert.rejects(
		context.stock_additional.operational_uom.applyDefault(
			{ doc: { doctype: "Sales Invoice" } },
			row,
		),
		/resolver unavailable/,
	);
	assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
		{
			method: "stock_additional.api.get_operational_uom",
			args: { item_code: "ITEM-1", warehouse: "Stores - C" },
			type: "GET",
		},
	]);
	assert.deepEqual(
		{ uom: row.uom, conversion_factor: row.conversion_factor, qty: row.qty, stock_qty: row.stock_qty },
		{ uom: "Pcs", conversion_factor: 1, qty: 7, stock_qty: 7 },
	);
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

test("precision-2 defaults preserve representable normal-row stock quantity", async () => {
	const context = loadOperationalUOM();
	installFormatter(context, 2);
	const row = {
		name: "ROW-PRECISION-NORMAL",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		uom: "Pcs",
		conversion_factor: 1,
		qty: 3,
		stock_qty: 3,
	};
	context.frappe.xcall = async () => resolved({ uom: "Set", conversion_factor: 6 });
	const writes = [];
	let state;
	context.frappe.model = {
		set_value: async (_doctype, name, values) => {
			writes.push({ values, applying: state.applyingRows.has(name) });
			Object.assign(row, values);
			if (Object.hasOwn(values, "qty")) {
				row.qty = Number(row.qty.toFixed(context.frappe.get_precision()));
				row.stock_qty = row.qty * row.conversion_factor;
			}
		},
	};
	state = context.stock_additional.operational_uom;

	await state.applyDefault({ doc: { doctype: "Sales Invoice" } }, row);

	assert.deepEqual(JSON.parse(JSON.stringify(writes)), [
		{
			values: { uom: "Set", conversion_factor: 6, qty: 1 / 2 },
			applying: true,
		},
	]);
	assert.equal(row.qty, 1 / 2);
	assert.equal(row.stock_qty, 3);
	assert.equal(row.conversion_factor, 6);
	assert.equal(state.explicitRows.has(row.name), false);
});

test("precision-2 defaults fail before mutation when physical quantity is not representable", async () => {
	const context = loadOperationalUOM();
	installFormatter(context, 2);
	const row = {
		name: "ROW-PRECISION-REJECT",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		uom: "Pcs",
		conversion_factor: 1,
		qty: 1,
		stock_qty: 1,
	};
	context.frappe.xcall = async () => resolved({ uom: "Set", conversion_factor: 6 });
	const writes = [];
	context.frappe.model = {
		set_value: async (_doctype, _name, values) => {
			writes.push(values);
			Object.assign(row, values);
		},
	};
	const state = context.stock_additional.operational_uom;

	await assert.rejects(
		state.applyDefault({ doc: { doctype: "Sales Order" } }, row),
		/Physical quantity cannot be represented at the configured quantity precision/,
	);
	assert.deepEqual(writes, []);
	assert.deepEqual(
		{ uom: row.uom, conversion_factor: row.conversion_factor, qty: row.qty, stock_qty: row.stock_qty },
		{ uom: "Pcs", conversion_factor: 1, qty: 1, stock_qty: 1 },
	);
});

test("precision-2 defaults preserve representable Stock Entry transfer quantity", async () => {
	const context = loadOperationalUOM();
	installFormatter(context, 2);
	const row = {
		name: "ROW-PRECISION-STOCK-ENTRY",
		doctype: "Stock Entry Detail",
		__islocal: true,
		item_code: "ITEM-1",
		s_warehouse: "Source - C",
		t_warehouse: "Target - C",
		uom: "Pcs",
		conversion_factor: 1,
		qty: 3,
		transfer_qty: 3,
	};
	context.frappe.xcall = async () => resolved({ uom: "Set", conversion_factor: 6 });
	const writes = [];
	let state;
	context.frappe.model = {
		set_value: async (_doctype, name, values) => {
			writes.push({ values, applying: state.applyingRows.has(name) });
			Object.assign(row, values);
			if (Object.hasOwn(values, "qty")) {
				row.qty = Number(row.qty.toFixed(context.frappe.get_precision()));
				row.transfer_qty = row.qty * row.conversion_factor;
			}
		},
	};
	state = context.stock_additional.operational_uom;

	await state.applyDefault({ doc: { doctype: "Stock Entry" } }, row);

	assert.deepEqual(JSON.parse(JSON.stringify(writes)), [
		{
			values: { uom: "Set", conversion_factor: 6, qty: 1 / 2 },
			applying: true,
		},
	]);
	assert.equal(row.qty, 1 / 2);
	assert.equal(row.transfer_qty, 3);
	assert.equal(row.conversion_factor, 6);
	assert.equal(state.explicitRows.has(row.name), false);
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
		qty: 12,
		stock_qty: 12,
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

test("core server-detail uom commit during item_code application does not mark the row explicit", async () => {
	const context = loadOperationalUOM();
	const state = context.stock_additional.operational_uom;
	context.frappe.get_precision = () => 3;
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () =>
		resolved({ uom: "Box", conversion_factor: 5, stock_uom: "Nos", must_be_whole_number: false });
	const row = {
		name: "ROW-STOCK-ENTRY",
		doctype: "Stock Entry Detail",
		__islocal: true,
		item_code: "ITEM-1",
		s_warehouse: "Stores - C",
		t_warehouse: "Finished Goods - C",
		uom: "Nos",
		conversion_factor: 1,
		qty: 1,
		transfer_qty: 1,
		stock_qty: 1,
	};
	const frm = { doc: { doctype: "Stock Entry", items: [row] }, cscript: {} };
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((candidate) => candidate.name === name);
	// Core stock_entry.js applies server details through frappe.model.set_value, and
	// Frappe re-triggers the wrapped cscript.uom handler while the wrapped item_code
	// handler is still awaiting its original. That programmatic commit is not a
	// manual user edit and must not mark the row explicit.
	context.frappe.model = {
		set_value: (_doctype, name, values) => {
			const target = frm.doc.items.find((candidate) => candidate.name === name);
			Object.assign(target, values);
			return Promise.resolve(frm.cscript.uom(frm.doc, "Stock Entry Detail", name));
		},
	};
	frm.cscript.item_code = function (_doc, cdt, cdn) {
		return context.frappe.model.set_value(cdt, cdn, {
			uom: "Nos",
			conversion_factor: 1,
		});
	};
	frm.cscript.uom = function () {
		return Promise.resolve();
	};
	state.install_transaction_adapter(frm);

	await frm.cscript.item_code(frm.doc, "Stock Entry Detail", row.name);

	assert.equal(state.explicitRows.has(row.name), false);
	assert.equal(state.automaticRows.has(row.name), true);
	assert.deepEqual(
		{
			uom: row.uom,
			conversion_factor: row.conversion_factor,
			qty: row.qty,
			transfer_qty: row.transfer_qty,
		},
		{ uom: "Box", conversion_factor: 5, qty: 0.2, transfer_qty: 1 },
	);

	// Same Desk sequence with the programmatic commit arriving late: core's uom
	// handler resolves its own server round-trip after the original item_code
	// handler resolved, while the operational application is still in flight.
	const lateRow = {
		name: "ROW-STOCK-ENTRY-LATE",
		doctype: "Stock Entry Detail",
		__islocal: true,
		item_code: "ITEM-1",
		s_warehouse: "Stores - C",
		t_warehouse: "Finished Goods - C",
		uom: "Nos",
		conversion_factor: 1,
		qty: 1,
		transfer_qty: 1,
		stock_qty: 1,
	};
	frm.doc.items.push(lateRow);
	let releaseResolver;
	context.frappe.xcall = () => new Promise((resolve) => (releaseResolver = resolve));

	const application = frm.cscript.item_code(frm.doc, "Stock Entry Detail", lateRow.name);
	// Let the original resolve, quiescence pass, and the operational application
	// reach its pending resolver.
	while (!releaseResolver) await new Promise((resolve) => setTimeout(resolve, 0));
	// Late core detail application: uom committed programmatically now.
	lateRow.uom = "Nos";
	await frm.cscript.uom(frm.doc, "Stock Entry Detail", lateRow.name);
	releaseResolver(
		resolved({ uom: "Box", conversion_factor: 5, stock_uom: "Nos", must_be_whole_number: false }),
	);
	await application;

	assert.equal(state.explicitRows.has(lateRow.name), false);
	assert.equal(state.automaticRows.has(lateRow.name), true);
	assert.deepEqual(
		{
			uom: lateRow.uom,
			conversion_factor: lateRow.conversion_factor,
			qty: lateRow.qty,
			transfer_qty: lateRow.transfer_qty,
		},
		{ uom: "Box", conversion_factor: 5, qty: 0.2, transfer_qty: 1 },
	);
});

test("transaction adapter no-ops when child metadata lacks required standard fields", async () => {
	for (const [parentDoctype, childDoctype] of [
		["Subcontracting Order", "Subcontracting Order Item"],
		["Subcontracting Receipt", "Subcontracting Receipt Item"],
	]) {
		const context = loadOperationalUOM();
		const row = {
			name: `ROW-${parentDoctype}`,
			doctype: childDoctype,
			__islocal: true,
			item_code: "ITEM-1",
			warehouse: "Stores - C",
			qty: 1,
			conversion_factor: 1,
		};
		const frm = { doc: { doctype: parentDoctype, items: [row] }, cscript: {} };
		const availableFields = new Set(["qty", "conversion_factor"]);
		context.frappe.meta.has_field = (doctype, fieldname) =>
			doctype === childDoctype && availableFields.has(fieldname);
		context.frappe.get_doc = (_doctype, name) =>
			frm.doc.items.find((candidate) => candidate.name === name);
		context.frappe.after_server_call = async () => {};
		let originalCalls = 0;
		let resolverCalls = 0;
		let mutationCalls = 0;
		frm.cscript.item_code = () => {
			originalCalls += 1;
		};
		context.frappe.xcall = async () => {
			resolverCalls += 1;
			return resolved();
		};
		context.frappe.model = {
			set_value: async (_doctype, _name, values) => {
				mutationCalls += 1;
				Object.assign(row, values);
			},
		};
		context.stock_additional.operational_uom.install_transaction_adapter(frm);

		await frm.cscript.item_code(frm.doc, childDoctype, row.name);

		assert.equal(originalCalls, 1, parentDoctype);
		assert.equal(resolverCalls, 0, parentDoctype);
		assert.equal(mutationCalls, 0, parentDoctype);
		assert.deepEqual(
			{ qty: row.qty, uom: row.uom, conversion_factor: row.conversion_factor },
			{ qty: 1, uom: undefined, conversion_factor: 1 },
			parentDoctype,
		);
	}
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
	const pendingToken = state.reservePendingExplicitItemCode("ITEM-2");
	state.bindPendingExplicitItemCode(rows[1], pendingToken);
	state.install_transaction_adapter(frm);

	await frm.cscript.item_code(frm.doc, "Sales Invoice Item", "ROW-BARCODE");
	await frm.cscript.item_code(frm.doc, "Sales Invoice Item", "ROW-PENDING");
	assert.equal(rows[0].uom, "Barcode Box");
	assert.equal(rows[1].uom, "POS Box");
	assert.equal(state.explicitRows.has("ROW-BARCODE"), true);
	assert.equal(state.explicitRows.has("ROW-PENDING"), true);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-2"), false);
});

test("POS barcode explicitness requires a barcode and positive conversion factor", () => {
	const { isExplicitPOSBarcode } = loadOperationalUOM({ pointOfSale: true }).stock_additional.operational_uom;

	assert.equal(isExplicitPOSBarcode({ barcode: "B-1", conversion_factor: 12 }), true);
	assert.equal(isExplicitPOSBarcode({ batch_no: "LOT-1", uom: "Pcs" }), false);
	assert.equal(isExplicitPOSBarcode({ barcode: "B-2", uom: "Pcs" }), false);
	assert.equal(isExplicitPOSBarcode({ item_code: "ITEM-1", barcode: "B-3", conversion_factor: 0 }), false);
	assert.equal(isExplicitPOSBarcode({ item_code: "ITEM-1", barcode: "B-4", conversion_factor: -1 }), false);
	assert.equal(isExplicitPOSBarcode({ barcode: "B-5", conversion_factor: "not-a-number" }), false);
});

test("POS pending explicit markers are cleaned after on_cart_update resolves or rejects", async () => {
	const events = [];
	let reject = false;
	const rejection = new Error("POS add failed");
	let state;
	class Controller {
		on_cart_update(args) {
			const itemCode = args?.item?.item_code;
			events.push({ itemCode, pending: state.pendingExplicitItemCodes.has(itemCode) });
			return reject ? Promise.reject(rejection) : Promise.resolve("added");
		}
	}
	const pageThis = { page: true };
	const pageCalls = [];
	const pageResult = { loaded: true };
	const context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		pointOfSalePage(...args) {
			pageCalls.push({ thisValue: this, args });
			return pageResult;
		},
	});
	state = context.stock_additional.operational_uom;

	const page = context.frappe.pages["point-of-sale"];
	assert.equal(page.on_page_load.call(pageThis, "wrapper"), pageResult);
	assert.deepEqual(pageCalls, [{ thisValue: pageThis, args: ["wrapper"] }]);

	const controller = new context.erpnext.PointOfSale.Controller();
	await assert.doesNotReject(
		controller.on_cart_update({ item: { item_code: "ITEM-1", barcode: "B-1", conversion_factor: 12 } }),
	);
	assert.deepEqual(events, [{ itemCode: "ITEM-1", pending: true }]);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-1"), false);

	reject = true;
	await assert.rejects(
		controller.on_cart_update({ item: { item_code: "ITEM-2", barcode: "B-2", conversion_factor: 24 } }),
		rejection,
	);
	assert.deepEqual(events[1], { itemCode: "ITEM-2", pending: true });
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-2"), false);
});

test("POS pending tokens survive overlapping additions and are consumed by each transaction row", async () => {
	const deferred = [];
	const rows = [];
	let context;
	let frm;
	class Controller {
		constructor(wrapper) {
			this.frm = wrapper.frm;
		}

		on_cart_update(args) {
			const row = {
				name: `ROW-POS-${rows.length + 1}`,
				doctype: "POS Invoice Item",
				__islocal: true,
				item_code: args.item.item_code,
				uom: args.item.uom,
			};
			rows.push(row);
			this.frm.doc.items.push(row);
			this.trigger_new_item_events(row);
			return new Promise((resolve) => deferred.push(resolve));
		}

		trigger_new_item_events(row) {
			return this.frm.script_manager.trigger("item_code", row.doctype, row.name);
		}
	}
	frm = {
		doc: { doctype: "POS Invoice", items: [] },
		cscript: { item_code: () => undefined },
	};
	context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		pointOfSalePage(wrapper) {
			wrapper.pos = new context.erpnext.PointOfSale.Controller(wrapper);
		},
	});
	const state = context.stock_additional.operational_uom;
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	frm.script_manager = {
		trigger: (_field, _doctype, name) => frm.cscript.item_code(frm.doc, "POS Invoice Item", name),
	};
	const posWrapper = { frm };
	context.frappe.pages["point-of-sale"].on_page_load(posWrapper);
	const controller = posWrapper.pos;
	const item = { item_code: "ITEM-SAME", barcode: "B-SAME", conversion_factor: 12, uom: "POS Box" };

	const first = controller.on_cart_update({ item });
	const second = controller.on_cart_update({ item });
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(state.explicitRows.has("ROW-POS-1"), true);
	assert.equal(state.explicitRows.has("ROW-POS-2"), true);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-SAME"), false);

	deferred[0]();
	await first;
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-SAME"), false);

	deferred[1]();
	await second;
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-SAME"), false);
});

test("POS row ownership keeps a same-item non-barcode addition non-explicit", async () => {
	const rows = [];
	const itemCodeResolvers = [];
	let context;
	let frm;
	class Controller {
		constructor(wrapper) {
			this.frm = wrapper.frm;
		}

		async on_cart_update(args) {
			const row = {
				name: `ROW-POS-OWNERSHIP-${rows.length + 1}`,
				doctype: "POS Invoice Item",
				__islocal: true,
				item_code: args.item.item_code,
				uom: args.item.uom,
				warehouse: "Stores - C",
				qty: 12,
				stock_qty: 12,
				conversion_factor: 1,
			};
			rows.push(row);
			this.frm.doc.items.push(row);
			await this.trigger_new_item_events(row);
			return row;
		}

		trigger_new_item_events(row) {
			return this.frm.script_manager.trigger("item_code", row.doctype, row.name);
		}
	}
	frm = {
		doc: { doctype: "POS Invoice", items: [], set_warehouse: "Stores - C" },
		cscript: {
			item_code: () => new Promise((resolve) => itemCodeResolvers.push(resolve)),
			uom: () => undefined,
		},
	};
	frm.script_manager = {
		trigger: (_field, _doctype, name) => frm.cscript.item_code(frm.doc, "POS Invoice Item", name),
	};
	context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		pointOfSalePage() {},
	});
	context.frappe.pages["point-of-sale"].on_page_load({});
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	let resolverCalls = 0;
	context.frappe.xcall = async () => {
		resolverCalls += 1;
		return resolved({ uom: "Pack", conversion_factor: 12 });
	};
	context.frappe.model = {
		set_value: async (_doctype, name, values) => {
			const row = frm.doc.items.find((candidate) => candidate.name === name);
			Object.assign(row, values);
			if (values.uom) await frm.cscript.uom(frm.doc, row.doctype, row.name);
		},
	};
	const state = context.stock_additional.operational_uom;
	const controller = new context.erpnext.PointOfSale.Controller({ frm });
	const barcodeAdd = controller.on_cart_update({
		item: { item_code: "ITEM-POS-OWNERSHIP", barcode: "B-POS-OWNERSHIP", conversion_factor: 12, uom: "Box" },
	});
	const normalAdd = controller.on_cart_update({
		item: { item_code: "ITEM-POS-OWNERSHIP", uom: "Box" },
	});
	assert.equal(itemCodeResolvers.length, 2);

	itemCodeResolvers[1]();
	await normalAdd;
	itemCodeResolvers[0]();
	await barcodeAdd;

	assert.equal(resolverCalls, 1);
	assert.equal(state.explicitRows.has(rows[0].name), true);
	assert.equal(state.explicitRows.has(rows[1].name), false);
	assert.equal(state.automaticRows.has(rows[1].name), true);
});

test("POS producer cleanup releases only its own unconsumed token", async () => {
	const deferred = [];
	class Controller {
		on_cart_update() {
			return new Promise((resolve) => deferred.push(resolve));
		}
	}
	const context = loadOperationalUOM({ pointOfSale: true, posController: Controller });
	const state = context.stock_additional.operational_uom;
	context.frappe.pages["point-of-sale"].on_page_load({});
	const controller = new context.erpnext.PointOfSale.Controller();
	const item = { item_code: "ITEM-CLEANUP", barcode: "B-CLEANUP", conversion_factor: 12 };

	const first = controller.on_cart_update({ item });
	const second = controller.on_cart_update({ item });
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-CLEANUP"), true);

	deferred[0]();
	await first;
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-CLEANUP"), true);

	deferred[1]();
	await second;
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-CLEANUP"), false);
});

test("POS controller installs the transaction adapter on its internal form before core events", async () => {
	const events = [];
	let context;
	const row = {
		name: "ROW-INTERNAL-FRM",
		doctype: "POS Invoice Item",
		__islocal: true,
		item_code: "ITEM-INTERNAL",
		uom: "POS Box",
	};
	const frm = {
		doc: { doctype: "POS Invoice", items: [row] },
		cscript: {
			item_code() {
				events.push("core-item-code");
			},
		},
	};
	frm.script_manager = {
		trigger: (_field, _doctype, name) => frm.cscript.item_code(frm.doc, "POS Invoice Item", name),
	};
	class Controller {
		constructor(wrapper) {
			this.frm = wrapper.frm;
		}

		on_cart_update(args) {
			events.push("core-on-cart-update");
			return this.trigger_new_item_events(row);
		}

		trigger_new_item_events(itemRow) {
			return this.frm.script_manager.trigger("item_code", itemRow.doctype, itemRow.name);
		}
	}
	context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		pointOfSalePage(wrapper) {
			wrapper.pos = new context.erpnext.PointOfSale.Controller(wrapper);
		},
	});
	const state = context.stock_additional.operational_uom;
	context.frappe.get_doc = (_doctype, name) => (name === row.name ? row : undefined);
	context.frappe.after_server_call = async () => {};
	const originalInstall = state.install_transaction_adapter;
	state.install_transaction_adapter = (candidate) => {
		assert.equal(candidate, frm);
		events.push("install-transaction-adapter");
		return originalInstall(candidate);
	};

	const wrapper = { frm };
	const page = context.frappe.pages["point-of-sale"];
	page.on_page_load(wrapper);
	const controller = wrapper.pos;
	await controller.on_cart_update({
		item: { item_code: row.item_code, barcode: "B-INTERNAL", conversion_factor: 12, doctype: row.doctype },
	});

	assert.deepEqual(events, ["install-transaction-adapter", "core-on-cart-update", "core-item-code"]);
	assert.equal(state.explicitRows.has(row.name), true);
});

test("POS item selector restores explicit barcode data from the selected search result", () => {
	const selected = [];
	class ItemSelector {
		constructor({ events }) {
			this.events = events;
			this.items = [
				{
					item_code: "ITEM-SELECTED",
					serial_no: "undefined",
					barcode: "B-SELECTED",
					conversion_factor: 12,
					batch_no: "BATCH-1",
					uom: "Box",
					stock_uom: "Pcs",
				},
			];
			this.bind_events();
		}

		bind_events() {
			this.click = () =>
				this.events.item_selected({
					field: "qty",
					value: "+1",
					item: {
						item_code: "ITEM-SELECTED",
						batch_no: "BATCH-1",
						serial_no: undefined,
						uom: "Box",
						rate: 100,
						stock_uom: "Pcs",
					},
				});
		}
	}
	class Controller {}
	const context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		posItemSelector: ItemSelector,
		pointOfSalePage() {},
	});
	context.frappe.pages["point-of-sale"].on_page_load({});
	const selector = new context.erpnext.PointOfSale.ItemSelector({
		events: { item_selected: (args) => selected.push(args) },
	});
	selector.click();

	assert.deepEqual(JSON.parse(JSON.stringify(selected)), [
		{
			field: "qty",
			value: "+1",
			item: {
				item_code: "ITEM-SELECTED",
				batch_no: "BATCH-1",
				uom: "Box",
				rate: 100,
				stock_uom: "Pcs",
				barcode: "B-SELECTED",
				conversion_factor: 12,
			},
		},
	]);
});

test("POS item selector leaves a stale same-item result unchanged", () => {
	const selected = [];
	const item = {
		item_code: "ITEM-STALE",
		batch_no: "BATCH-1",
		serial_no: undefined,
		uom: "Box",
		stock_uom: "Pcs",
	};
	class ItemSelector {
		constructor({ events }) {
			this.events = events;
			this.items = [
				{
					item_code: "ITEM-STALE",
					batch_no: "BATCH-1",
					serial_no: undefined,
					uom: "Pcs",
					stock_uom: "Pcs",
					barcode: "B-STALE",
					conversion_factor: 1,
				},
			];
			this.bind_events();
		}

		bind_events() {
			this.click = () => this.events.item_selected({ item });
		}
	}
	class Controller {}
	const context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		posItemSelector: ItemSelector,
		pointOfSalePage() {},
	});
	context.frappe.pages["point-of-sale"].on_page_load({});
	const selector = new context.erpnext.PointOfSale.ItemSelector({
		events: { item_selected: (args) => selected.push(args) },
	});
	selector.click();

	assert.equal(selected.length, 1);
	assert.deepEqual(selected[0].item, item);
	assert.equal("barcode" in selected[0].item, false);
	assert.equal("conversion_factor" in selected[0].item, false);
});

test("POS item selector does not enrich duplicate identical search results", () => {
	const selected = [];
	const item = {
		item_code: "ITEM-DUPLICATE",
		batch_no: "BATCH-1",
		serial_no: undefined,
		uom: "Box",
		stock_uom: "Pcs",
	};
	const stored = {
		...item,
		barcode: "B-DUPLICATE",
		conversion_factor: 12,
	};
	class ItemSelector {
		constructor({ events }) {
			this.events = events;
			this.items = [{ ...stored }, { ...stored }];
			this.bind_events();
		}

		bind_events() {
			this.click = () => this.events.item_selected({ item });
		}
	}
	class Controller {}
	const context = loadOperationalUOM({
		pointOfSale: true,
		posController: Controller,
		posItemSelector: ItemSelector,
		pointOfSalePage() {},
	});
	context.frappe.pages["point-of-sale"].on_page_load({});
	const selector = new context.erpnext.PointOfSale.ItemSelector({
		events: { item_selected: (args) => selected.push(args) },
	});
	selector.click();

	assert.equal(selected.length, 1);
	assert.deepEqual(selected[0].item, item);
	assert.equal("barcode" in selected[0].item, false);
	assert.equal("conversion_factor" in selected[0].item, false);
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
		qty: 12,
		stock_qty: 12,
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

test("scanner invocation binds barcode intent when set_barcode normalizes the value", async () => {
	let resolverCalls = 0;
	let row;
	let context;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			row = {
				name: "ROW-BARCODE-LIFECYCLE",
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: null,
				uom: null,
				qty: 1,
				stock_qty: 1,
				conversion_factor: 1,
				warehouse: "Stores - C",
			};
			this.frm.doc.items = [row];
			this.set_barcode(row, `${data.barcode}-NORMALIZED`);
			return this.set_item(row, data.item_code).then(() => this.set_barcode_uom(row, data.uom).then(() => row));
		}

		set_barcode(row, barcode) {
			row.barcode = barcode;
			return Promise.resolve();
		}

		set_item(row, itemCode) {
			return context.frappe.model.set_value(row.doctype, row.name, { item_code: itemCode });
		}

		set_barcode_uom(row, uom) {
			return context.frappe.model.set_value(row.doctype, row.name, { uom });
		}
	};
	context = loadOperationalUOM({ scannerClass });
	const frm = { doc: { doctype: "Sales Invoice", items: [], set_warehouse: "Stores - C" }, cscript: {} };
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((candidate) => candidate.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () => {
		resolverCalls += 1;
		throw new Error("barcode UOM must not resolve");
	};
	context.frappe.model = {
		set_value: async (_doctype, _name, values) => {
			Object.assign(row, values);
			if (values.item_code) await frm.cscript.item_code(frm.doc, row.doctype, row.name);
			if (values.uom) await frm.cscript.uom(frm.doc, row.doctype, row.name);
		},
	};
	frm.cscript.item_code = () => undefined;
	frm.cscript.uom = () => undefined;
	const state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	await assert.doesNotReject(
		scanner.update_table({
			item_code: "ITEM-1",
			barcode: "ITEM-BARCODE",
			uom: "Box",
			conversion_factor: 12,
		}),
	);
	assert.equal(resolverCalls, 0);
	assert.equal(row.barcode, "ITEM-BARCODE-NORMALIZED");
	assert.equal(row.uom, "Box");
	assert.equal(state.explicitRows.has(row.name), true);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-1"), false);
});

test("process_scan rejects a nonrepresentable enriched increment before core row mutation", async () => {
	let context;
	let updateTableCalls = 0;
	let setItemCalls = 0;
	let cleanupCalls = 0;
	const row = {
		name: "ROW-SCAN-PREFLIGHT",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: null,
		batch_no: null,
		uom: "Nos",
		conversion_factor: 1,
		qty: 0,
		stock_qty: 0,
	};
	const snapshot = { ...row };
	const scanData = {
		item_code: "ITEM-1",
		batch_no: "BATCH-1",
		uom: "Box",
		conversion_factor: 12,
		has_batch_no: 1,
		has_serial_no: 0,
	};

	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
			this.scan_barcode_field = { value: "BATCH-1", set_value() {} };
		}

		process_scan() {
			return new Promise((resolve, reject) => {
				this.scan_api_call(this.scan_barcode_field.value, (response) => {
					const data = response?.message;
					if (!data || !Object.keys(data).length) {
						this.clean_up();
						reject();
						return;
					}
					this.update_table(data).then(resolve).catch(() => {
						this.clean_up();
						reject();
					});
				});
			});
		}

		scan_api_call(_input, callback) {
			callback({ message: scanData });
		}

		update_table(data) {
			updateTableCalls += 1;
			row.item_code = data.item_code;
			row.batch_no = data.batch_no;
			return this.set_item(row, data.item_code).then(() => row);
		}

		set_item(target, itemCode) {
			setItemCalls += 1;
			target.item_code = itemCode;
			target.qty += 1;
			target.stock_qty = target.qty;
			return Promise.resolve();
		}

		clean_up() {
			cleanupCalls += 1;
		}

		play_fail_sound() {}
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] } };
	context = loadOperationalUOM({ scannerClass });
	installFormatter(context, 2);
	context.stock_additional.operational_uom.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	await assert.rejects(scanner.process_scan());
	assert.equal(updateTableCalls, 0);
	assert.equal(setItemCalls, 0);
	assert.equal(cleanupCalls, 1);
	assert.deepEqual(row, snapshot);
});

test("concurrent identical barcode scans consume one explicit token per row", async () => {
	let context;
	let rowNumber = 0;
	const rows = [];
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: `ROW-SAME-BARCODE-${++rowNumber}`,
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: null,
				barcode: null,
				uom: null,
				qty: 1,
				stock_qty: 1,
				conversion_factor: 1,
				warehouse: "Stores - C",
			};
			rows.push(row);
			this.frm.doc.items.push(row);
			this.set_barcode(row, data.barcode);
			return this.set_item(row, data.item_code)
				.then(() => this.set_barcode_uom(row, data.uom))
				.then(() => row);
		}

		set_barcode(row, barcode) {
			row.barcode = barcode;
		}

		set_item(row, itemCode) {
			return context.frappe.model.set_value(row.doctype, row.name, { item_code: itemCode });
		}

		set_barcode_uom(row, uom) {
			return context.frappe.model.set_value(row.doctype, row.name, { uom });
		}
	};
	const frm = {
		doc: { doctype: "Sales Invoice", items: [], set_warehouse: "Stores - C" },
		cscript: {
			item_code: () => undefined,
			uom: () => undefined,
		},
	};
	context = loadOperationalUOM({ scannerClass });
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.xcall = async () => {
		throw new Error("each barcode row must consume its own explicit token");
	};
	context.frappe.model = {
		set_value: async (_doctype, name, values) => {
			const row = frm.doc.items.find((candidate) => candidate.name === name);
			Object.assign(row, values);
			if (values.item_code) await frm.cscript.item_code(frm.doc, row.doctype, row.name);
			if (values.uom) await frm.cscript.uom(frm.doc, row.doctype, row.name);
		},
	};
	const state = context.stock_additional.operational_uom;
	let consumedTokens = 0;
	const consumePendingExplicitItemCode = state.consumePendingExplicitItemCode;
	state.consumePendingExplicitItemCode = (row) => {
		const token = consumePendingExplicitItemCode(row);
		if (token) consumedTokens += 1;
		return token;
	};
	state.install_transaction_adapter(frm);
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });
	const data = {
		item_code: "ITEM-SAME-BARCODE",
		barcode: "BARCODE-SAME",
		uom: "Box",
		conversion_factor: 12,
	};

	const first = scanner.update_table(data);
	const second = scanner.update_table(data);
	await assert.doesNotReject(Promise.all([first, second]));

	assert.equal(rows.length, 2);
	assert.equal(state.explicitRows.has(rows[0].name), true);
	assert.equal(state.explicitRows.has(rows[1].name), true);
	assert.equal(consumedTokens, 2);
	assert.equal(state.pendingExplicitItemCodes.has(data.item_code), false);
});

test("same-barcode scanner invocation ownership survives interleaved rejection", async () => {
	let context;
	let state;
	let rowNumber = 0;
	const rows = [];
	const controls = [];
	const explicitAfterItem = [];
	const coreError = new Error("first scanner invocation failed");
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: `ROW-INTERLEAVED-BARCODE-${++rowNumber}`,
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: null,
				barcode: null,
				uom: null,
				qty: 1,
				stock_qty: 1,
				conversion_factor: 1,
				warehouse: "Stores - C",
			};
			rows.push(row);
			this.frm.doc.items.push(row);
			return new Promise((resolve, reject) => {
				controls.push({
					setBarcode: () => this.set_barcode(row, data.barcode),
					reject: () => reject(coreError),
					succeed: () => {
						Promise.resolve()
							.then(() => this.set_item(row, data.item_code))
							.then(() => {
								explicitAfterItem.push(state.explicitRows.has(row.name));
								return this.set_barcode_uom(row, data.uom);
							})
							.then(() => resolve(row), reject);
					},
				});
			});
		}

		set_barcode(row, barcode) {
			row.barcode = barcode;
		}

		set_item(row, itemCode) {
			return context.frappe.model.set_value(row.doctype, row.name, { item_code: itemCode });
		}

		set_barcode_uom(row, uom) {
			return context.frappe.model.set_value(row.doctype, row.name, { uom });
		}
	};
	const frm = {
		doc: { doctype: "Sales Invoice", items: [], set_warehouse: "Stores - C" },
		cscript: {
			item_code: () => undefined,
			uom: () => undefined,
		},
	};
	context = loadOperationalUOM({ scannerClass });
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	let resolverCalls = 0;
	context.frappe.xcall = async () => {
		resolverCalls += 1;
		return resolved();
	};
	context.frappe.model = {
		set_value: async (_doctype, name, values) => {
			const row = frm.doc.items.find((candidate) => candidate.name === name);
			Object.assign(row, values);
			if (values.item_code) await frm.cscript.item_code(frm.doc, row.doctype, row.name);
			if (values.uom) await frm.cscript.uom(frm.doc, row.doctype, row.name);
		},
	};
	state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });
	const data = {
		item_code: "ITEM-INTERLEAVED-BARCODE",
		barcode: "BARCODE-INTERLEAVED-SAME",
		uom: "Box",
		conversion_factor: 12,
	};

	const failed = scanner.update_table(data);
	const successful = scanner.update_table(data);
	assert.equal(controls.length, 2);
	controls[1].setBarcode();
	controls[0].setBarcode();
	controls[0].reject();
	await assert.rejects(failed, (error) => error === coreError);
	assert.equal(state.pendingExplicitItemCodes.get(data.item_code)?.length, 1);
	assert.equal(state.consumePendingExplicitItemCode(rows[0]), undefined);
	assert.equal(state.explicitRows.has(rows[0].name), false);

	controls[1].succeed();
	const successfulRow = await successful;
	assert.equal(successfulRow, rows[1]);
	assert.equal(explicitAfterItem[0], true);
	assert.equal(state.explicitRows.has(successfulRow.name), true);
	assert.equal(state.pendingExplicitItemCodes.has(data.item_code), false);
	assert.equal(resolverCalls, 0);

	const later = scanner.update_table(data);
	controls[2].setBarcode();
	controls[2].succeed();
	const laterRow = await later;
	assert.equal(explicitAfterItem[1], true);
	assert.equal(state.explicitRows.has(laterRow.name), true);
	assert.equal(state.pendingExplicitItemCodes.has(data.item_code), false);
	assert.equal(resolverCalls, 0);
});

test("scanner row ownership keeps a same-item non-barcode scan automatic", async () => {
	let context;
	let rowNumber = 0;
	const rows = [];
	const pendingUpdates = [];
	const itemCodeResolvers = [];
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: `ROW-SCANNER-OWNERSHIP-${++rowNumber}`,
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: data.item_code,
				barcode: null,
				uom: null,
				warehouse: "Stores - C",
				qty: 12,
				stock_qty: 12,
				conversion_factor: 1,
			};
			rows.push(row);
			this.frm.doc.items.push(row);
			if (data.barcode) this.set_barcode(row, data.barcode);
			return new Promise((resolve) => pendingUpdates.push({ row, resolve }));
		}

		set_barcode(row, barcode) {
			row.barcode = barcode;
		}
	};
	const frm = {
		doc: { doctype: "Sales Invoice", items: [], set_warehouse: "Stores - C" },
		cscript: {
			item_code: () => new Promise((resolve) => itemCodeResolvers.push(resolve)),
			uom: () => undefined,
		},
	};
	context = loadOperationalUOM({ scannerClass });
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {};
	let resolverCalls = 0;
	context.frappe.xcall = async () => {
		resolverCalls += 1;
		return resolved({ uom: "Pack", conversion_factor: 12 });
	};
	context.frappe.model = {
		set_value: async (_doctype, name, values) => {
			const row = frm.doc.items.find((candidate) => candidate.name === name);
			Object.assign(row, values);
			if (values.uom) await frm.cscript.uom(frm.doc, row.doctype, row.name);
		},
	};
	const state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });
	const barcodeScan = scanner.update_table({
		item_code: "ITEM-SCANNER-OWNERSHIP",
		barcode: "B-SCANNER-OWNERSHIP",
		uom: "Box",
		conversion_factor: 12,
	});
	const normalScan = scanner.update_table({ item_code: "ITEM-SCANNER-OWNERSHIP" });
	assert.equal(rows.length, 2);

	const normalItemCode = frm.cscript.item_code(frm.doc, rows[1].doctype, rows[1].name);
	const barcodeItemCode = frm.cscript.item_code(frm.doc, rows[0].doctype, rows[0].name);
	assert.equal(itemCodeResolvers.length, 2);

	itemCodeResolvers[0]();
	await normalItemCode;
	itemCodeResolvers[1]();
	await barcodeItemCode;

	assert.equal(resolverCalls, 1);
	assert.equal(state.explicitRows.has(rows[0].name), true);
	assert.equal(state.explicitRows.has(rows[1].name), false);
	assert.equal(state.automaticRows.has(rows[1].name), true);

	pendingUpdates[0].resolve(rows[0]);
	pendingUpdates[1].resolve(rows[1]);
	await Promise.all([barcodeScan, normalScan]);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-SCANNER-OWNERSHIP"), false);
});

test("stale warehouse responses cannot overwrite the latest row request", async () => {
	const context = loadOperationalUOM();
	const pending = [];
	const setValues = [];
	const row = {
		name: "ROW-WAREHOUSE-RACE",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Pack - C",
		uom: "Pack",
		conversion_factor: 12,
		qty: 4,
		stock_qty: 48,
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] } };
	context.frappe.xcall = (_method, args) =>
		new Promise((resolve) => pending.push({ args, resolve }));
	context.frappe.model = {
		set_value: async (_doctype, _name, values) => {
			setValues.push(values);
			Object.assign(row, values);
		},
	};
	const state = context.stock_additional.operational_uom;
	state.markAutomatic(row);

	const first = state.handleWarehouseChange(frm, row);
	row.warehouse = "Box - C";
	const second = state.handleWarehouseChange(frm, row);
	assert.equal(pending.length, 2);

	pending[1].resolve(resolved({ item_code: "ITEM-1", warehouse: "Box - C", uom: "Box", conversion_factor: 24 }));
	await second;
	assert.deepEqual(JSON.parse(JSON.stringify(setValues)), [
		{ uom: "Box", conversion_factor: 24, qty: 2 },
	]);

	pending[0].resolve(resolved({ item_code: "ITEM-1", warehouse: "Pack - C", uom: "Pack", conversion_factor: 12 }));
	await first;
	assert.deepEqual(JSON.parse(JSON.stringify(setValues)), [
		{ uom: "Box", conversion_factor: 24, qty: 2 },
	]);
	assert.equal(row.warehouse, "Box - C");
	assert.equal(row.stock_qty, 48);
});

test("an item change invalidates an in-flight default response", async () => {
	const context = loadOperationalUOM();
	const pending = [];
	const setValues = [];
	const row = {
		name: "ROW-ITEM-RACE",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Stores - C",
		qty: 1,
		stock_qty: 1,
		conversion_factor: 1,
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] } };
	context.frappe.xcall = (_method, args) =>
		new Promise((resolve) => pending.push({ args, resolve }));
	context.frappe.model = {
		set_value: async (_doctype, _name, values) => {
			setValues.push(values);
			Object.assign(row, values);
		},
	};
	const state = context.stock_additional.operational_uom;
	const request = state.applyDefault(frm, row);
	assert.deepEqual(JSON.parse(JSON.stringify(pending[0].args)), {
		item_code: "ITEM-1",
		warehouse: "Stores - C",
	});
	row.item_code = "ITEM-2";
	pending[0].resolve(resolved({ item_code: "ITEM-1" }));
	await request;
	assert.deepEqual(JSON.parse(JSON.stringify(setValues)), []);
	assert.equal(state.automaticRows.has(row.name), false);
});

test("batch scanner UOM set_value stays automatic through the wrapped uom event", async () => {
	let context;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
		}

		set_batch_no(row, batchNo) {
			return context.frappe.model.set_value(row.doctype, row.name, { batch_no: batchNo });
		}

		set_barcode_uom(row, uom) {
			return context.frappe.model.set_value(row.doctype, row.name, { uom });
		}
	};
	context = loadOperationalUOM({ scannerClass });
	const row = {
		name: "ROW-BATCH-LIFECYCLE",
		doctype: "Sales Invoice Item",
		__islocal: true,
		item_code: "ITEM-1",
		warehouse: "Pack - C",
		batch_no: null,
		uom: null,
		qty: 4,
		stock_qty: 48,
		conversion_factor: 12,
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [row] }, cscript: {} };
	context.frappe.get_doc = (_doctype, name) => frm.doc.items.find((candidate) => candidate.name === name);
	context.frappe.after_server_call = async () => {};
	context.frappe.model = {
		set_value: async (_doctype, _name, values) => {
			Object.assign(row, values);
			if (values.uom) await frm.cscript.uom(frm.doc, row.doctype, row.name);
		},
	};
	frm.cscript.uom = () => undefined;
	const state = context.stock_additional.operational_uom;
	state.install_transaction_adapter(frm);
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	await scanner.set_batch_no(row, "BATCH-1");
	await scanner.set_barcode_uom(row, "Pack");
	assert.equal(state.automaticRows.has(row.name), true);
	assert.equal(state.explicitRows.has(row.name), false);

	const setValues = [];
	context.frappe.xcall = async () => resolved({ uom: "Box", conversion_factor: 24 });
	context.frappe.model.set_value = async (_doctype, _name, values) => {
		setValues.push(values);
		Object.assign(row, values);
	};
	row.warehouse = "Box - C";
	await state.handleWarehouseChange(frm, row);
	assert.deepEqual(JSON.parse(JSON.stringify(setValues)), [
		{ uom: "Box", conversion_factor: 24, qty: 2 },
	]);
});

test("rejected scanner UOM clears applying and scan association state", async () => {
	let context;
	let rowNumber = 0;
	const rows = [];
	let rejectedApplying;
	let manualApplying;
	let secondScanApplying;
	let rejectCore = true;
	const coreError = new Error("core scanner UOM failed");
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: `ROW-REJECTION-${++rowNumber}`,
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: "ITEM-1",
				barcode: null,
				uom: null,
			};
			rows.push(row);
			this.set_barcode(row, data.barcode);
			return this.set_barcode_uom(row, data.uom).then(() => row);
		}

		set_barcode(row, barcode) {
			row.barcode = barcode;
		}

		set_barcode_uom(row, uom) {
			const state = context.stock_additional.operational_uom;
			if (row === rows[0] && rejectCore) {
				rejectCore = false;
				rejectedApplying = state.applyingRows.has(row.name);
				return Promise.reject(coreError);
			}
			if (row === rows[1]) secondScanApplying = state.applyingRows.has(row.name);
			else manualApplying = state.applyingRows.has(row.name);
			row.uom = uom;
			return Promise.resolve();
		}
	};
	context = loadOperationalUOM({ scannerClass });
	const frm = { doc: { doctype: "Sales Invoice", set_warehouse: "Stores - C" } };
	const state = context.stock_additional.operational_uom;
	state.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	let rejection;
	try {
		await scanner.update_table({
			item_code: "ITEM-1",
			barcode: "REUSED-BARCODE",
			uom: "Box",
			conversion_factor: 12,
		});
	} catch (error) {
		rejection = error;
	}
	assert.equal(rejection, coreError);
	const rejectedRow = rows[0];
	assert.equal(rejectedApplying, true);
	assert.equal(state.applyingRows.has(rejectedRow.name), false);
	assert.equal(state.pendingExplicitItemCodes.has("ITEM-1"), false);

	rejectedRow.barcode = null;
	await scanner.set_barcode_uom(rejectedRow, "Manual");
	assert.equal(manualApplying, false);
	assert.equal(state.applyingRows.has(rejectedRow.name), false);

	const nextRow = await scanner.update_table({ item_code: "ITEM-1", barcode: "REUSED-BARCODE" });
	assert.equal(secondScanApplying, false);
	assert.equal(nextRow.uom, undefined);
	assert.equal(state.explicitRows.has(nextRow.name), false);
	assert.equal(state.applyingRows.has(nextRow.name), false);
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

	const barcodeRow = await scanner.update_table({
		item_code: "ITEM-1",
		barcode: "ITEM-BARCODE",
		uom: "Box",
		conversion_factor: 12,
	});
	assert.equal(explicitSeenByOriginal, true);
	assert.equal(defaultMutatedRow, false);
	assert.equal(barcodeRow.uom, "Box");
	assert.equal(state.explicitRows.has(barcodeRow.name), true);

	const batchRow = await scanner.update_table({ item_code: "ITEM-1", batch_no: "BATCH-1", uom: "Carton" });
	assert.equal(batchRow.uom, "Operational Default");
	assert.equal(state.automaticRows.has(batchRow.name), true);
});

test("set_barcode_uom without an invocation receiver cannot claim explicit intent", async () => {
	let explicitSeenByOriginal;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
		}

		set_barcode_uom(row, uom) {
			explicitSeenByOriginal = context.stock_additional.operational_uom.explicitRows.has(row.name);
			row.uom = uom;
		}
	};
	const context = loadOperationalUOM({ scannerClass });
	const row = { name: "ROW-VALUE-ONLY", barcode: "VALUE-ONLY-BARCODE" };
	const state = context.stock_additional.operational_uom;
	state.install_scanner_adapter({ doc: { doctype: "Sales Invoice" } });
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm: {} });

	await scanner.set_barcode_uom(row, "Box");

	assert.equal(explicitSeenByOriginal, false);
	assert.equal(state.explicitRows.has(row.name), false);
	assert.equal(state.applyingRows.has(row.name), false);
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

	const barcodeScan = scanner.update_table({
		item_code: "ITEM-1",
		barcode: "ITEM-BARCODE",
		uom: "Box",
		conversion_factor: 12,
	});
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

test("scanner restores batch UOM and physical quantity after delayed price-list overwrite", async () => {
	let context;
	let pendingOverwrite;
	let releaseOverwrite;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: "ROW-DELAYED-PRICE-LIST",
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: null,
				batch_no: null,
				uom: null,
				conversion_factor: 1,
				qty: 0,
				stock_qty: 0,
			};
			this.frm.doc.items = [row];

			return Promise.resolve()
				.then(() => this.set_barcode(row, data.barcode))
				.then(() => this.set_item(row, data.item_code, data.barcode, data.batch_no))
				.then(() => this.set_batch_no(row, data.batch_no))
				.then(() => this.clean_up())
				.then(() => this.set_barcode_uom(row, data.uom))
				.then(() => {
					row.conversion_factor = data.conversion_factor;
					row.qty = 1;
					row.stock_qty = data.conversion_factor;
					pendingOverwrite = new Promise((resolve) => {
						releaseOverwrite = () => {
							Object.assign(row, {
								batch_no: null,
								uom: "Nos",
								conversion_factor: 1,
								stock_qty: 1,
							});
							resolve();
						};
					});
					return row;
				});
		}

		set_barcode(row, barcode) {
			row.barcode = barcode;
		}

		set_item(row, itemCode) {
			return context.frappe.model.set_value(row.doctype, row.name, {
				item_code: itemCode,
				qty: 1,
			});
		}

		set_batch_no(row, batchNo) {
			return context.frappe.model.set_value(row.doctype, row.name, { batch_no: batchNo });
		}

		clean_up() {}

		set_barcode_uom(row, uom) {
			return context.frappe.model.set_value(row.doctype, row.name, { uom });
		}
	};
	context = loadOperationalUOM({ scannerClass });
	context.frappe.model = {
		set_value: async (_doctype, _name, values) => {
			Object.assign(context.frappe.get_doc("Sales Invoice Item", "ROW-DELAYED-PRICE-LIST"), values);
		},
	};
	context.frappe.get_doc = (_doctype, name) => context.frm?.doc.items.find((row) => row.name === name);
	context.frappe.after_server_call = async () => {
		if (pendingOverwrite) {
			const pending = pendingOverwrite;
			pendingOverwrite = undefined;
			releaseOverwrite();
			await pending;
		}
	};
	const frm = {
		doc: { doctype: "Sales Invoice", items: [] },
		cscript: {},
	};
	context.frm = frm;
	context.stock_additional.operational_uom.install_transaction_adapter(frm);
	context.stock_additional.operational_uom.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });

	const row = await scanner.update_table({
		item_code: "ITEM-1",
		batch_no: "BATCH-1",
		uom: "Pair",
		conversion_factor: 2,
	});
	await context.frappe.after_server_call();

	assert.deepEqual(
		{
			batch_no: row.batch_no,
			uom: row.uom,
			conversion_factor: row.conversion_factor,
			qty: row.qty,
			stock_qty: row.stock_qty,
		},
		{
			batch_no: "BATCH-1",
			uom: "Pair",
			conversion_factor: 2,
			qty: 1,
			stock_qty: 2,
		},
	);
});

test("batch scans restore their stock increment when the batch price handler is still pending", async () => {
	let context;
	let releaseBatchHandler;
	const scannerClass = class BarcodeScanner {
		constructor({ frm }) {
			this.frm = frm;
			this.items_table_name = "items";
		}

		update_table(data) {
			const row = {
				name: "ROW-PENDING-BATCH-HANDLER",
				doctype: "Sales Invoice Item",
				__islocal: true,
				item_code: null,
				batch_no: null,
				uom: null,
				conversion_factor: 1,
				qty: 0,
				stock_qty: 0,
			};
			this.frm.doc.items = [row];

			return Promise.resolve()
				.then(() => this.set_item(row, data.item_code))
				.then(() => this.set_batch_no(row, data.batch_no))
				.then(() => this.set_barcode_uom(row, data.uom))
				.then(() => row);
		}

		set_item(row, itemCode) {
			row.item_code = itemCode;
			row.qty = 1;
			row.stock_qty = 1;
			return Promise.resolve(1);
		}

		set_batch_no(row, batchNo) {
			row.batch_no = batchNo;
			return new Promise((resolve) => {
				releaseBatchHandler = resolve;
			});
		}

		set_barcode_uom(row, uom) {
			row.uom = uom;
			row.conversion_factor = 2;
			return Promise.resolve();
		}
	};
	const frm = { doc: { doctype: "Sales Invoice", items: [] } };
	context = loadOperationalUOM({ scannerClass });
	context.stock_additional.operational_uom.install_scanner_adapter(frm);
	const scanner = new context.erpnext.utils.BarcodeScanner({ frm });
	const scan = scanner.update_table({
		item_code: "ITEM-PENDING-BATCH-HANDLER",
		batch_no: "BATCH-PENDING-BATCH-HANDLER",
		uom: "Pair",
		conversion_factor: 2,
	});

	let settled = false;
	scan.then(() => {
		settled = true;
	});
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(settled, false);
	releaseBatchHandler();
	const row = await scan;
	assert.deepEqual(
		{
			batch_no: row.batch_no,
			uom: row.uom,
			conversion_factor: row.conversion_factor,
			qty: row.qty,
			stock_qty: row.stock_qty,
		},
		{
			batch_no: "BATCH-PENDING-BATCH-HANDLER",
			uom: "Pair",
			conversion_factor: 2,
			qty: 0.5,
			stock_qty: 1,
		},
	);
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
