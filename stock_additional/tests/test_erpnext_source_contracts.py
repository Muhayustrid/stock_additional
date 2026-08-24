from pathlib import Path

import erpnext
from frappe.tests import IntegrationTestCase


class TestERPNextSourceContracts(IntegrationTestCase):
	def test_barcode_scanner_methods_keep_adapter_contract(self):
		source = Path(erpnext.__file__).parent / "public/js/utils/barcode_scanner.js"
		text = source.read_text()

		for method in ("scan_api_call(input, callback)", "update_table(data)", "set_barcode_uom(row, uom)"):
			self.assertIn(method, text, f"SOURCE CONTRACT: missing BarcodeScanner method {method}")
