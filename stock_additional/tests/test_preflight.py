from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.migration import preflight


BAKERY_SCANNER = "bakery_manufacturing.overrides.barcode_scanner.custom_scan_barcode"
STOCK_SCANNER = "stock_additional.overrides.barcode_scanner.custom_scan_barcode"


class TestStockPreflightAssertClean(IntegrationTestCase):
	def _clean_report(self, phase="final"):
		return {
			"phase": phase,
			"custom_uom_items": {"ok": True, "invalid": []},
			"custom_field": {
				"ok": True,
				"name": "Item-custom_default_uom_warehouse",
				"database_exists": True,
				"mismatches": {},
				"fixture_owners": ["stock_additional"],
			},
			"scanner_hook": {
				"ok": True,
				"method": "erpnext.stock.utils.scan_barcode",
				"providers": [{"app": "stock_additional", "path": STOCK_SCANNER}],
				"effective": STOCK_SCANNER,
				"expected": STOCK_SCANNER,
				"signature_matches_core": True,
			},
			"legacy_references": {"ok": True, "references": []},
		}

	def test_invalid_item_blocks_cutover(self):
		report = self._clean_report()
		report["custom_uom_items"] = {
			"ok": False,
			"invalid": [{"item_code": "ITEM-1", "reason": "non_positive"}],
		}
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_duplicate_provider_blocks_cutover(self):
		report = self._clean_report()
		report["scanner_hook"] = {
			"ok": False,
			"method": "erpnext.stock.utils.scan_barcode",
			"providers": [
				{"app": "bakery_manufacturing", "path": BAKERY_SCANNER},
				{"app": "stock_additional", "path": STOCK_SCANNER},
			],
			"effective": STOCK_SCANNER,
			"expected": STOCK_SCANNER,
			"signature_matches_core": True,
		}
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_fixture_definition_mismatch_blocks_cutover(self):
		report = self._clean_report()
		report["custom_field"]["ok"] = False
		report["custom_field"]["mismatches"] = {"module": [None, "Stock Additional"]}
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_wrong_effective_method_blocks_cutover(self):
		report = self._clean_report()
		report["scanner_hook"]["ok"] = False
		report["scanner_hook"]["effective"] = BAKERY_SCANNER
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_signature_mismatch_blocks_cutover(self):
		report = self._clean_report()
		report["scanner_hook"]["ok"] = False
		report["scanner_hook"]["signature_matches_core"] = False
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_wrong_fixture_owner_blocks_cutover(self):
		report = self._clean_report()
		report["custom_field"]["ok"] = False
		report["custom_field"]["fixture_owners"] = ["bakery_manufacturing"]
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_legacy_references_block_cutover(self):
		report = self._clean_report()
		report["legacy_references"]["ok"] = False
		report["legacy_references"]["references"] = [
			{
				"kind": "Server Script",
				"name": "Legacy Script",
				"field": "script",
				"path": BAKERY_SCANNER,
			}
		]
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_staged_upgrade_contract_enforced(self):
		report = self._clean_report(phase="staged_upgrade")
		report["custom_uom_items"]["ok"] = False
		report["custom_uom_items"]["invalid"] = [{"item_code": "ITEM-2", "reason": "missing"}]
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="staged_upgrade")


class TestFixtureOwnerCollection(IntegrationTestCase):
	@patch("stock_additional.migration.preflight.frappe.get_installed_apps", return_value=["target", "duplicate", "bare", "unfiltered", "other"])
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_fixture_syntaxes_and_duplicate_declarations(self, get_hooks, _apps):
		declarations = {
			"target": [{"dt": "Custom Field", "filters": [["name", "=", "Item-custom_default_uom_warehouse"]]}],
			"duplicate": [
				{"dt": "Custom Field", "filters": [["name", "=", "Item-custom_default_uom_warehouse"]]},
				{"dt": "Custom Field", "filters": [["name", "in", ["Item-custom_default_uom_warehouse"]]]},
			],
			"bare": ["Custom Field"],
			"unfiltered": [{"dt": "Custom Field"}],
			"other": [{"dt": "Custom Field", "filters": [["name", "=", "Other"]]}],
		}
		get_hooks.side_effect = lambda app_name=None, **kwargs: {"fixtures": declarations[app_name]}

		self.assertEqual(
			preflight._collect_fixture_owners(),
			["bare", "duplicate", "target", "unfiltered"],
		)

	@patch("stock_additional.migration.preflight.frappe.get_installed_apps", return_value=["field_equals", "field_in"])
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_fieldname_equals_and_in_select_target(self, get_hooks, _apps):
		declarations = {
			"field_equals": [{"dt": "Custom Field", "filters": [["fieldname", "=", "custom_default_uom_warehouse"]]}],
			"field_in": [{"dt": "Custom Field", "filters": [["fieldname", "in", ["other", "custom_default_uom_warehouse"]]]}],
		}
		get_hooks.side_effect = lambda app_name=None, **kwargs: {"fixtures": declarations[app_name]}

		self.assertEqual(preflight._collect_fixture_owners(), ["field_equals", "field_in"])


class TestStockPreflightExecution(IntegrationTestCase):
	@patch("stock_additional.migration.preflight.frappe.db.get_all")
	@patch("stock_additional.migration.preflight.frappe.db.exists", return_value=True)
	def test_legacy_references_include_client_script_and_scheduled_job(self, _exists, get_all):
		get_all.side_effect = [
			[],
			[{"name": "Legacy Client"}],
			[{"name": "Legacy Job"}],
			[],
			[],
			[],
		]

		references = preflight.collect_legacy_references()

		self.assertEqual(
			[(row["kind"], row["name"]) for row in references],
			[("Client Script", "Legacy Client"), ("Scheduled Job Type", "Legacy Job")],
		)

	def test_run_and_check_return_structured_report(self):
		report = preflight.run(phase="final")
		self.assertIn("phase", report)
		self.assertEqual(report["phase"], "final")
		self.assertIn("custom_uom_items", report)
		self.assertIn("custom_field", report)
		self.assertIn("scanner_hook", report)
		self.assertIn("legacy_references", report)

	def test_read_only_guarantee(self):
		item_code = f"TEST-PF-ITEM-{frappe.generate_hash(length=8)}"
		item = frappe.get_doc({
			"doctype": "Item",
			"item_code": item_code,
			"item_name": item_code,
			"item_group": "Products",
			"stock_uom": "Nos",
		}).insert(ignore_permissions=True)

		field_modified = frappe.db.get_value(
			"Custom Field", "Item-custom_default_uom_warehouse", "modified"
		)
		item_modified = frappe.db.get_value("Item", item_code, "modified")

		with patch("frappe.db.commit", side_effect=AssertionError("db.commit was called")), \
			patch("frappe.db.set_value", side_effect=AssertionError("db.set_value was called")), \
			patch("frappe.db.delete", side_effect=AssertionError("db.delete was called")), \
			patch("frappe.model.document.Document.save", side_effect=AssertionError("Doc.save was called")), \
			patch("frappe.model.document.Document.insert", side_effect=AssertionError("Doc.insert was called")):

			report = preflight.run(phase="final")
			self.assertIsInstance(report, dict)

		new_field_modified = frappe.db.get_value(
			"Custom Field", "Item-custom_default_uom_warehouse", "modified"
		)
		new_item_modified = frappe.db.get_value("Item", item_code, "modified")

		self.assertEqual(field_modified, new_field_modified)
		self.assertEqual(item_modified, new_item_modified)
