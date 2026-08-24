from pathlib import Path

import erpnext
import frappe
from frappe.tests import IntegrationTestCase


class TestERPNextSourceContracts(IntegrationTestCase):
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
