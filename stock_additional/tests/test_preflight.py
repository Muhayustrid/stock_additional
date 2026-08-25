from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.migration import preflight
from stock_additional.tests import fixtures

BAKERY_SCANNER = "bakery_manufacturing.overrides.barcode_scanner.custom_scan_barcode"
STOCK_SCANNER = "stock_additional.overrides.barcode_scanner.custom_scan_barcode"
DEFAULT_CUSTOM_FIELD = "Item-custom_default_uom_warehouse"
WAREHOUSE_CUSTOM_FIELD = "Item-custom_warehouse_uoms"


def _clean_field_report(name):
	return {
		"ok": True,
		"name": name,
		"database_checked": True,
		"database_exists": True,
		"mismatches": {},
		"fixture_mismatches": {},
		"fixture_owners": ["stock_additional"],
	}


class TestStockPreflightAssertClean(IntegrationTestCase):
	def _clean_report(self, phase="final"):
		return {
			"phase": phase,
			"custom_uom_items": {"ok": True, "invalid": []},
			"custom_fields": {
				DEFAULT_CUSTOM_FIELD: _clean_field_report(DEFAULT_CUSTOM_FIELD),
				WAREHOUSE_CUSTOM_FIELD: _clean_field_report(WAREHOUSE_CUSTOM_FIELD),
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
		report["custom_fields"][DEFAULT_CUSTOM_FIELD]["ok"] = False
		report["custom_fields"][DEFAULT_CUSTOM_FIELD]["mismatches"] = {"module": [None, "Stock Additional"]}
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_missing_warehouse_field_blocks_cutover(self):
		report = self._clean_report()
		field = report["custom_fields"][WAREHOUSE_CUSTOM_FIELD]
		field["ok"] = False
		field["database_exists"] = False
		field["mismatches"] = {"name": [None, WAREHOUSE_CUSTOM_FIELD]}

		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_wrong_warehouse_field_options_blocks_cutover(self):
		report = self._clean_report()
		field = report["custom_fields"][WAREHOUSE_CUSTOM_FIELD]
		field["ok"] = False
		field["mismatches"] = {"options": ["Other Child", "Item Warehouse UOM"]}

		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="final")

	def test_duplicate_warehouse_field_owner_blocks_cutover(self):
		report = self._clean_report()
		field = report["custom_fields"][WAREHOUSE_CUSTOM_FIELD]
		field["ok"] = False
		field["fixture_owners"] = ["other_app", "stock_additional"]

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
		report["custom_fields"][DEFAULT_CUSTOM_FIELD]["ok"] = False
		report["custom_fields"][DEFAULT_CUSTOM_FIELD]["fixture_owners"] = ["bakery_manufacturing"]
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

	def test_report_phase_mismatch_blocks_cutover(self):
		report = self._clean_report(phase="final")
		with self.assertRaises(frappe.ValidationError):
			preflight.assert_clean(report, phase="staged_upgrade")


class TestFixtureOwnerCollection(IntegrationTestCase):
	@patch(
		"stock_additional.migration.preflight.frappe.get_installed_apps",
		return_value=["target", "duplicate", "bare", "unfiltered", "other"],
	)
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_fixture_syntaxes_and_duplicate_declarations(self, get_hooks, _apps):
		declarations = {
			"target": [
				{"dt": "Custom Field", "filters": [["name", "=", "Item-custom_default_uom_warehouse"]]}
			],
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
			preflight._collect_fixture_owners(DEFAULT_CUSTOM_FIELD),
			["bare", "duplicate", "target", "unfiltered"],
		)

	@patch(
		"stock_additional.migration.preflight.frappe.get_installed_apps",
		return_value=["field_equals", "field_in"],
	)
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_fieldname_equals_and_in_select_target(self, get_hooks, _apps):
		declarations = {
			"field_equals": [
				{"dt": "Custom Field", "filters": [["fieldname", "=", "custom_default_uom_warehouse"]]}
			],
			"field_in": [
				{
					"dt": "Custom Field",
					"filters": [["fieldname", "in", ["other", "custom_default_uom_warehouse"]]],
				}
			],
		}
		get_hooks.side_effect = lambda app_name=None, **kwargs: {"fixtures": declarations[app_name]}

		self.assertEqual(
			preflight._collect_fixture_owners(DEFAULT_CUSTOM_FIELD), ["field_equals", "field_in"]
		)

	@patch(
		"stock_additional.migration.preflight.frappe.get_installed_apps",
		return_value=["qualified", "qualified_other", "pair", "dict_filters"],
	)
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_doctype_qualified_and_short_filter_forms(self, get_hooks, _apps):
		"""Every filter shape ``frappe/database/query.py`` accepts must be read.

		Previously a four-element doctype-qualified filter raised ``ValueError``
		during unpacking, which a bare ``except`` swallowed — dropping a real
		owner and letting the ownership gate report clean.
		"""
		declarations = {
			"qualified": [
				{
					"dt": "Custom Field",
					"filters": [["Custom Field", "name", "=", "Item-custom_default_uom_warehouse"]],
				}
			],
			"qualified_other": [
				{"dt": "Custom Field", "filters": [["Custom Field", "name", "=", "Item-unrelated"]]}
			],
			"pair": [{"dt": "Custom Field", "filters": [["name", "Item-custom_default_uom_warehouse"]]}],
			"dict_filters": [
				{"dt": "Custom Field", "filters": {"name": "Item-custom_default_uom_warehouse"}}
			],
		}
		get_hooks.side_effect = lambda app_name=None, **kwargs: {"fixtures": declarations[app_name]}

		self.assertEqual(
			preflight._collect_fixture_owners(DEFAULT_CUSTOM_FIELD),
			["dict_filters", "pair", "qualified"],
		)

	@patch(
		"stock_additional.migration.preflight.frappe.get_installed_apps",
		return_value=["unreadable_shape", "broken_hooks"],
	)
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_unparseable_declarations_claim_ownership(self, get_hooks, _apps):
		"""An ownership gate must never report clean because it could not parse."""
		declarations = {
			"unreadable_shape": [{"dt": "Custom Field", "filters": [["name", "=", "x", "y", "z"]]}],
		}

		def hooks(app_name=None, **kwargs):
			if app_name == "broken_hooks":
				raise RuntimeError("hooks unreadable")
			return {"fixtures": declarations[app_name]}

		get_hooks.side_effect = hooks

		self.assertEqual(
			preflight._collect_fixture_owners(DEFAULT_CUSTOM_FIELD),
			["broken_hooks", "unreadable_shape"],
		)

	@patch(
		"stock_additional.migration.preflight.frappe.get_installed_apps",
		return_value=["or_filtered"],
	)
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_or_filters_are_read(self, get_hooks, _apps):
		"""``frappe/utils/fixtures.py`` honors ``or_filters``, so the gate must too."""
		get_hooks.side_effect = lambda app_name=None, **kwargs: {
			"fixtures": [
				{
					"dt": "Custom Field",
					"or_filters": [["name", "=", "Item-custom_default_uom_warehouse"]],
				}
			]
		}

		self.assertEqual(preflight._collect_fixture_owners(DEFAULT_CUSTOM_FIELD), ["or_filtered"])

	@patch(
		"stock_additional.migration.preflight.frappe.get_installed_apps",
		return_value=["default_owner", "warehouse_owner"],
	)
	@patch("stock_additional.migration.preflight.frappe.get_hooks")
	def test_requested_field_identity_selects_only_its_owner(self, get_hooks, _apps):
		declarations = {
			"default_owner": [{"dt": "Custom Field", "filters": [["name", "=", DEFAULT_CUSTOM_FIELD]]}],
			"warehouse_owner": [{"dt": "Custom Field", "filters": [["name", "=", WAREHOUSE_CUSTOM_FIELD]]}],
		}
		get_hooks.side_effect = lambda app_name=None, **kwargs: {"fixtures": declarations[app_name]}

		self.assertEqual(preflight._collect_fixture_owners(DEFAULT_CUSTOM_FIELD), ["default_owner"])
		self.assertEqual(preflight._collect_fixture_owners(WAREHOUSE_CUSTOM_FIELD), ["warehouse_owner"])


class TestCustomFieldContractCollection(IntegrationTestCase):
	@patch(
		"stock_additional.migration.preflight._collect_fixture_owners",
		return_value=["stock_additional"],
	)
	@patch("stock_additional.migration.preflight.frappe.db.get_value", return_value=None)
	def test_missing_warehouse_field_is_reported(self, _get_value, _owners):
		report = preflight.collect_custom_field_contract(WAREHOUSE_CUSTOM_FIELD, require_database=True)

		self.assertFalse(report["ok"])
		self.assertTrue(report["database_checked"])
		self.assertFalse(report["database_exists"])

	@patch(
		"stock_additional.migration.preflight._collect_fixture_owners",
		return_value=["stock_additional"],
	)
	@patch("stock_additional.migration.preflight.frappe.db.get_value")
	def test_wrong_warehouse_field_options_are_reported(self, get_value, _owners):
		get_value.return_value = frappe._dict(
			{
				"name": WAREHOUSE_CUSTOM_FIELD,
				"dt": "Item",
				"fieldname": "custom_warehouse_uoms",
				"fieldtype": "Table",
				"options": "Other Child",
				"insert_after": "custom_default_uom_warehouse",
				"module": "Stock Additional",
			}
		)

		report = preflight.collect_custom_field_contract(WAREHOUSE_CUSTOM_FIELD, require_database=True)

		self.assertFalse(report["ok"])
		self.assertEqual(report["mismatches"], {"options": ["Other Child", "Item Warehouse UOM"]})

	@patch(
		"stock_additional.migration.preflight._collect_fixture_owners",
		return_value=["other_app", "stock_additional"],
	)
	@patch("stock_additional.migration.preflight.frappe.db.get_value")
	def test_duplicate_warehouse_field_ownership_is_reported(self, get_value, _owners):
		get_value.return_value = frappe._dict(
			{
				"name": WAREHOUSE_CUSTOM_FIELD,
				"dt": "Item",
				"fieldname": "custom_warehouse_uoms",
				"fieldtype": "Table",
				"options": "Item Warehouse UOM",
				"insert_after": "custom_default_uom_warehouse",
				"module": "Stock Additional",
			}
		)

		report = preflight.collect_custom_field_contract(WAREHOUSE_CUSTOM_FIELD, require_database=True)

		self.assertFalse(report["ok"])
		self.assertEqual(report["fixture_owners"], ["other_app", "stock_additional"])


class TestOperationalUOMConfigurationCollection(IntegrationTestCase):
	def _collect(self, *, global_items=None, override_items=None, overrides=None, conversions=None):
		global_items = [frappe._dict(row) for row in (global_items or [])]
		override_items = [frappe._dict(row) for row in (override_items or [])]
		overrides = [frappe._dict(row) for row in (overrides or [])]
		conversions = [frappe._dict(row) for row in (conversions or [])]

		def get_all(doctype, filters=None, fields=None, **kwargs):
			if doctype == "Item":
				if filters and "custom_default_uom_warehouse" in filters:
					return global_items
				return override_items
			if doctype == "Item Warehouse UOM":
				return overrides
			if doctype == "UOM Conversion Detail":
				return conversions
			raise AssertionError(f"Unexpected query for {doctype}")

		with patch("stock_additional.migration.preflight.frappe.db.get_all", side_effect=get_all):
			return preflight.collect_invalid_custom_uom_items(include_warehouse_overrides=True)

	def test_global_missing_conversion_uses_operational_report_shape(self):
		invalid = self._collect(
			global_items=[
				{
					"name": "ITEM-GLOBAL",
					"stock_uom": "Nos",
					"custom_default_uom_warehouse": "Box",
				}
			]
		)

		self.assertEqual(
			invalid,
			[
				{
					"item_code": "ITEM-GLOBAL",
					"warehouse": None,
					"uom": "Box",
					"conversion_factor": 0.0,
					"reason": "missing",
				}
			],
		)

	def test_duplicate_warehouse_rows_are_invalid(self):
		invalid = self._collect(
			override_items=[{"name": "ITEM-DUP", "stock_uom": "Nos"}],
			overrides=[
				{"parent": "ITEM-DUP", "warehouse": "Stores - X", "uom": "Box"},
				{"parent": "ITEM-DUP", "warehouse": "Stores - X", "uom": "Box"},
			],
			conversions=[{"parent": "ITEM-DUP", "uom": "Box", "conversion_factor": 2}],
		)

		self.assertEqual(
			invalid,
			[
				{
					"item_code": "ITEM-DUP",
					"warehouse": "Stores - X",
					"uom": "Box",
					"conversion_factor": 2.0,
					"reason": "duplicate_warehouse",
				}
			],
		)

	def test_missing_warehouse_conversion_is_invalid(self):
		invalid = self._collect(
			override_items=[{"name": "ITEM-MISSING", "stock_uom": "Nos"}],
			overrides=[{"parent": "ITEM-MISSING", "warehouse": "Stores - X", "uom": "Box"}],
		)

		self.assertEqual(invalid[0]["reason"], "missing")
		self.assertEqual(invalid[0]["conversion_factor"], 0.0)
		self.assertEqual(invalid[0]["warehouse"], "Stores - X")

	def test_non_positive_warehouse_conversion_is_invalid(self):
		invalid = self._collect(
			override_items=[{"name": "ITEM-ZERO", "stock_uom": "Nos"}],
			overrides=[{"parent": "ITEM-ZERO", "warehouse": "Stores - X", "uom": "Box"}],
			conversions=[{"parent": "ITEM-ZERO", "uom": "Box", "conversion_factor": 0}],
		)

		self.assertEqual(invalid[0]["reason"], "non_positive")
		self.assertEqual(invalid[0]["conversion_factor"], 0.0)
		self.assertEqual(invalid[0]["warehouse"], "Stores - X")

	def test_negative_warehouse_conversion_is_invalid(self):
		invalid = self._collect(
			override_items=[{"name": "ITEM-NEGATIVE", "stock_uom": "Nos"}],
			overrides=[{"parent": "ITEM-NEGATIVE", "warehouse": "Stores - X", "uom": "Box"}],
			conversions=[{"parent": "ITEM-NEGATIVE", "uom": "Box", "conversion_factor": -6}],
		)

		self.assertEqual(invalid[0]["reason"], "non_positive")
		self.assertEqual(invalid[0]["conversion_factor"], -6.0)
		self.assertEqual(invalid[0]["warehouse"], "Stores - X")


class TestStockPreflightExecution(IntegrationTestCase):
	def setUp(self):
		super().setUp()
		self.addCleanup(frappe.db.rollback)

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
		self.assertEqual(set(report["custom_fields"]), {DEFAULT_CUSTOM_FIELD, WAREHOUSE_CUSTOM_FIELD})
		self.assertIn("scanner_hook", report)
		self.assertIn("legacy_references", report)

	def test_unknown_phase_fails_closed(self):
		with self.assertRaises(frappe.ValidationError):
			preflight.run(phase="unknown")

	def test_staged_upgrade_does_not_touch_unsynced_warehouse_schema(self):
		def get_all(doctype, filters=None, fields=None, **kwargs):
			if doctype == "Item Warehouse UOM":
				raise AssertionError("staged preflight queried the unsynced child table")
			if doctype == "Item":
				self.assertNotIn("custom_warehouse_uoms", fields or [])
				return []
			if doctype == "UOM Conversion Detail":
				return []
			raise AssertionError(f"Unexpected staged query for {doctype}")

		def get_value(doctype, name, fields, **kwargs):
			if name == WAREHOUSE_CUSTOM_FIELD:
				raise AssertionError("staged preflight queried the unsynced Custom Field")
			return frappe._dict(
				{
					"name": DEFAULT_CUSTOM_FIELD,
					"dt": "Item",
					"fieldname": "custom_default_uom_warehouse",
					"fieldtype": "Link",
					"options": "UOM",
					"insert_after": "stock_uom",
					"module": None,
				}
			)

		with (
			patch("stock_additional.migration.preflight.frappe.db.get_all", side_effect=get_all),
			patch("stock_additional.migration.preflight.frappe.db.get_value", side_effect=get_value),
			patch(
				"stock_additional.migration.preflight._collect_fixture_owners",
				return_value=["stock_additional"],
			),
			patch(
				"stock_additional.migration.preflight.collect_scanner_providers",
				return_value=[{"app": "stock_additional", "path": STOCK_SCANNER}],
			),
			patch("stock_additional.migration.preflight.collect_legacy_references", return_value=[]),
			patch("stock_additional.migration.preflight._check_signature_match", return_value=True),
			patch(
				"stock_additional.migration.preflight.frappe.get_hooks",
				return_value={"erpnext.stock.utils.scan_barcode": STOCK_SCANNER},
			),
		):
			report = preflight.run(phase="staged_upgrade")

		self.assertTrue(report["custom_fields"][WAREHOUSE_CUSTOM_FIELD]["ok"])
		self.assertFalse(report["custom_fields"][WAREHOUSE_CUSTOM_FIELD]["database_checked"])

	def test_read_only_guarantee(self):
		item_code = f"TEST-PF-ITEM-{frappe.generate_hash(length=8)}"
		frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": item_code,
				"item_name": item_code,
				"item_group": fixtures.item_group(),
				"stock_uom": fixtures.base_uom(),
			}
		).insert(ignore_permissions=True)

		field_modified = frappe.db.get_value("Custom Field", "Item-custom_default_uom_warehouse", "modified")
		item_modified = frappe.db.get_value("Item", item_code, "modified")

		with (
			patch("frappe.db.commit", side_effect=AssertionError("db.commit was called")),
			patch("frappe.db.set_value", side_effect=AssertionError("db.set_value was called")),
			patch("frappe.db.delete", side_effect=AssertionError("db.delete was called")),
			patch("frappe.model.document.Document.save", side_effect=AssertionError("Doc.save was called")),
			patch(
				"frappe.model.document.Document.insert", side_effect=AssertionError("Doc.insert was called")
			),
		):
			report = preflight.run(phase="final")
			self.assertIsInstance(report, dict)

		new_field_modified = frappe.db.get_value(
			"Custom Field", "Item-custom_default_uom_warehouse", "modified"
		)
		new_item_modified = frappe.db.get_value("Item", item_code, "modified")

		self.assertEqual(field_modified, new_field_modified)
		self.assertEqual(item_modified, new_item_modified)
