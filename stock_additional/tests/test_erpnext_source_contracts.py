from pathlib import Path

import erpnext
import frappe
from frappe.tests import IntegrationTestCase


class TestERPNextSourceContracts(IntegrationTestCase):
	def test_operational_stock_balance_pins_installed_core_report_shape(self):
		adapter = (
			Path(__file__).parents[1]
			/ "stock_additional/report/operational_stock_balance/operational_stock_balance.py"
		)
		self.assertTrue(adapter.is_file(), "SOURCE CONTRACT: missing Operational Stock Balance adapter")
		adapter_text = adapter.read_text()
		self.assertIn(
			"from erpnext.stock.report.stock_balance.stock_balance import execute as core_execute",
			adapter_text,
		)

		core = Path(erpnext.__file__).parent / "stock/report/stock_balance/stock_balance.py"
		core_text = core.read_text()
		self.assertIn("def execute(filters: StockBalanceFilter | None = None):", core_text)
		self.assertIn("return self.columns, self.data", core_text)
		for fieldname in (
			"item_code",
			"warehouse",
			"stock_uom",
			"opening_qty",
			"in_qty",
			"out_qty",
			"bal_qty",
		):
			self.assertIn(
				f'"fieldname": "{fieldname}"',
				core_text,
				f"SOURCE CONTRACT: installed Stock Balance missing {fieldname}",
			)

	def test_operational_batch_balance_pins_installed_core_report_shape(self):
		adapter = (
			Path(__file__).parents[1]
			/ "stock_additional/report/operational_batch_balance/operational_batch_balance.py"
		)
		self.assertTrue(adapter.is_file(), "SOURCE CONTRACT: missing Operational Batch Balance adapter")
		adapter_text = adapter.read_text()
		self.assertIn(
			"from erpnext.stock.report.available_batch_report.available_batch_report import execute as core_execute",
			adapter_text,
		)

		core = Path(erpnext.__file__).parent / "stock/report/available_batch_report/available_batch_report.py"
		core_text = core.read_text()
		self.assertIn("def execute(filters=None):", core_text)
		self.assertIn("return columns, data", core_text)
		for fieldname in ("item_code", "warehouse", "batch_no", "expiry_date", "balance_qty"):
			self.assertIn(
				f'"fieldname": "{fieldname}"',
				core_text,
				f"SOURCE CONTRACT: installed Available Batch Report missing {fieldname}",
			)

	def test_selector_adapter_pins_core_methods_and_bundle_call(self):
		selector = Path(erpnext.__file__).parent / "public/js/utils/serial_no_batch_selector.js"
		selector_text = selector.read_text()
		methods = [
			"\n\tget_filter_fields()",
			"\n\tget_dialog_table_fields()",
			"\n\tget_auto_data()",
			"\n\tupdate_bundle_entries()",
		]
		for method in methods:
			self.assertIn(method, selector_text, f"SOURCE CONTRACT: missing selector method {method}")
		self.assertIn("add_serial_batch_ledgers", selector_text)
		self.assertIn("entries: entries", selector_text)
		self.assertLess(
			selector_text.index(methods[0]),
			selector_text.index(methods[1]),
		)
		self.assertLess(
			selector_text.index(methods[1]),
			selector_text.index(methods[2]),
		)
		self.assertLess(
			selector_text.index(methods[2]),
			selector_text.index(methods[3]),
		)

	def test_stock_reconciliation_adapter_pins_core_quantity_paths(self):
		reconciliation = (
			Path(erpnext.__file__).parent / "stock/doctype/stock_reconciliation/stock_reconciliation.js"
		)
		reconciliation_text = reconciliation.read_text()
		for source in (
			"set_valuation_rate_and_qty: function (frm, cdt, cdn)",
			"set_amount_quantity: function (doc, cdt, cdn)",
			'erpnext.utils.pick_serial_and_batch_bundle(frm, cdt, cdn, "Inward")',
		):
			self.assertIn(source, reconciliation_text, f"SOURCE CONTRACT: missing {source}")

		item_definition = (
			Path(erpnext.__file__).parent
			/ "stock/doctype/stock_reconciliation_item/stock_reconciliation_item.json"
		)
		self.assertIn('"fieldname": "qty"', item_definition.read_text())

	def test_batch_adapters_pin_core_sources(self):
		batch_js = Path(erpnext.__file__).parent / "stock/doctype/batch/batch.js"
		batch_js_text = batch_js.read_text()
		for source in (
			'frappe.ui.form.on("Batch"',
			"make_dashboard: (frm) =>",
			'frm.trigger("make_dashboard")',
			'const section = frm.dashboard.add_section("", __("Stock Levels"));',
			'rows.find(".btn-move")',
			'rows.find(".btn-split")',
			"frappe.call({",
			'method: "erpnext.stock.doctype.batch.batch.get_batch_qty"',
		):
			self.assertIn(source, batch_js_text)

		batch_py = Path(erpnext.__file__).parent / "stock/doctype/batch/batch.py"
		batch_py_text = batch_py.read_text()
		get_batch_qty_start = batch_py_text.index("def get_batch_qty(")
		get_batch_qty = batch_py_text[
			get_batch_qty_start : batch_py_text.index("\ndef get_batches_by_oldest", get_batch_qty_start)
		]
		for parameter in (
			"batch_no=None",
			"warehouse=None",
			"item_code=None",
			"consider_negative_batches=False",
			"ignore_reserved_stock=False",
		):
			self.assertIn(parameter, get_batch_qty)
		self.assertIn("if not (batch_no and warehouse):", get_batch_qty)
		self.assertIn("return batches", get_batch_qty)

		serial_batch_bundle = (
			Path(erpnext.__file__).parent / "stock/doctype/serial_and_batch_bundle/serial_and_batch_bundle.py"
		)
		serial_batch_bundle_text = serial_batch_bundle.read_text()
		available_batches_start = serial_batch_bundle_text.index("def get_available_batches(kwargs):")
		available_batches_end = serial_batch_bundle_text.index(
			"\n\n# For work order and subcontracting", available_batches_start
		)
		available_batches = serial_batch_bundle_text[available_batches_start:available_batches_end]
		for output_field in (
			"batch_ledger.warehouse",
			'Sum(batch_ledger.qty).as_("qty")',
			".groupby(batch_ledger.batch_no, batch_ledger.warehouse)",
		):
			self.assertIn(output_field, available_batches)

	def test_barcode_scanner_methods_keep_adapter_contract(self):
		source = Path(erpnext.__file__).parent / "public/js/utils/barcode_scanner.js"
		text = source.read_text()

		for method in ("scan_api_call(input, callback)", "update_table(data)", "set_barcode_uom(row, uom)"):
			self.assertIn(method, text, f"SOURCE CONTRACT: missing BarcodeScanner method {method}")

	def test_barcode_scanner_sets_barcode_before_item(self):
		source = Path(erpnext.__file__).parent / "public/js/utils/barcode_scanner.js"
		text = source.read_text()
		start = text.index("\tupdate_table(data)")
		end = text.index("\n\t// batch and serial selector", start)
		update_table = text[start:end]
		for call in (
			"this.set_barcode(row, barcode)",
			"this.set_item(row, item_code, barcode, batch_no, serial_no)",
			"this.set_serial_no(row, serial_no)",
			"this.set_batch_no(row, batch_no)",
			"this.set_barcode_uom(row, uom)",
		):
			self.assertIn(call, update_table, f"SOURCE CONTRACT: update_table must call {call} on this")

		self.assertLess(
			update_table.index("this.set_barcode(row, barcode)"),
			update_table.index("this.set_item(row, item_code, barcode, batch_no, serial_no)"),
			"SOURCE CONTRACT: BarcodeScanner.update_table must set barcode before item",
		)

	def test_transaction_adapter_pins_handler_order_and_row_methods(self):
		script_manager = Path(frappe.__file__).parent / "public/js/frappe/form/script_manager.js"
		script_text = script_manager.read_text()
		self.assertLess(
			script_text.index("handlers.new_style.forEach"),
			script_text.index("handlers.old_style.forEach"),
		)
		self.assertLess(
			script_text.index("handlers.old_style.forEach"),
			script_text.index("return frappe.run_serially(tasks)"),
		)

		transaction = Path(erpnext.__file__).parent / "public/js/controllers/transaction.js"
		transaction_text = transaction.read_text()
		for method in (
			"item_code(doc, cdt, cdn)",
			"process_item_selection(doc, cdt, cdn)",
			"uom(doc, cdt, cdn)",
			"conversion_factor(doc, cdt, cdn, dont_fetch_price_list_rate)",
		):
			self.assertIn(
				method, transaction_text, f"SOURCE CONTRACT: missing TransactionController method {method}"
			)

		stock_entry = Path(erpnext.__file__).parent / "stock/doctype/stock_entry/stock_entry.js"
		stock_text = stock_entry.read_text()
		self.assertIn(
			"item_code(frm, cdt, cdn)", stock_text, "SOURCE CONTRACT: missing Stock Entry item_code"
		)
		self.assertIn("cstr(d.s_warehouse) || cstr(d.t_warehouse)", stock_text)

		pick_list = Path(erpnext.__file__).parent / "stock/doctype/pick_list/pick_list.js"
		pick_text = pick_list.read_text()
		self.assertIn(
			"item_code: (frm, cdt, cdn) =>", pick_text, "SOURCE CONTRACT: missing Pick List Item item_code"
		)
		self.assertIn("get_item_details(row.item_code, row.uom, row.warehouse", pick_text)

	def test_point_of_sale_lifecycle_contract(self):
		page = Path(erpnext.__file__).parent / "selling/page/point_of_sale/point_of_sale.js"
		self.assertIn(
			'frappe.require("point-of-sale.bundle.js"',
			page.read_text(),
			"SOURCE CONTRACT: POS page must load point-of-sale.bundle.js",
		)

		controller = Path(erpnext.__file__).parent / "selling/page/point_of_sale/pos_controller.js"
		controller_text = controller.read_text()
		self.assertTrue(
			"async on_cart_update(args)" in controller_text,
			"SOURCE CONTRACT: missing POS item-add lifecycle method",
		)
		self.assertIn(
			"await this.trigger_new_item_events(item_row)",
			controller_text,
			"SOURCE CONTRACT: POS item-add lifecycle must trigger new-item events",
		)
		self.assertIn(
			'await this.frm.script_manager.trigger("item_code"',
			controller_text,
			"SOURCE CONTRACT: POS new-item lifecycle must trigger item_code",
		)

		selector = Path(erpnext.__file__).parent / "selling/page/point_of_sale/pos_item_selector.js"
		selector_text = selector.read_text()
		self.assertIn("bind_events()", selector_text, "SOURCE CONTRACT: POS selector must bind item clicks")
		self.assertIn("this.barcode_scanned = true", selector_text)
		self.assertIn(
			"item: { item_code, batch_no, serial_no, uom, rate, stock_uom }",
			selector_text,
			"SOURCE CONTRACT: POS selector item payload changed",
		)
		filter_start = selector_text.index('\tfilter_items({ search_term = "" } = {})')
		items_assignment = selector_text.index("this.items = items", filter_start)
		items_render = selector_text.index("this.render_item_list(items)", items_assignment)
		self.assertLess(
			items_assignment,
			items_render,
			"SOURCE CONTRACT: POS selector must retain search results before rendering",
		)
