import inspect
import unittest
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.exceptions import InvalidCustomUOMError, OperationalUOMCompatibilityError
from stock_additional.tests import fixtures
from stock_additional.uom import validate_item_operational_uoms as _validate_item_operational_uoms

STOCK_UOM = "Pcs"
CUSTOM_UOM = "Pack"
UOM_METADATA = {STOCK_UOM: False, CUSTOM_UOM: True, "Box": True}


def item_doc(*, custom_uom=None, overrides=None, uoms=None, has_serial_no=0):
	return frappe._dict(
		name="ITEM-1",
		stock_uom=STOCK_UOM,
		has_serial_no=has_serial_no,
		custom_default_uom_warehouse=custom_uom,
		custom_warehouse_uoms=[frappe._dict(row) for row in (overrides or [])],
		uoms=[frappe._dict(row) for row in (uoms or [])],
	)


def validate_in_memory(item, method=None):
	with patch("stock_additional.uom._load_uom_metadata", return_value=UOM_METADATA):
		return _validate_item_operational_uoms(item, method)


class TestValidateItemOperationalUOM(unittest.TestCase):
	def test_compatibility_error_lists_missing_fields_in_order(self):
		error = OperationalUOMCompatibilityError("Operational Stock Balance", {"warehouse", "stock_qty"})

		self.assertEqual(error.missing_fields, {"warehouse", "stock_qty"})
		self.assertIn("stock_qty, warehouse", str(error))

	def test_validator_has_optional_method_default(self):
		method = inspect.signature(_validate_item_operational_uoms).parameters["method"]
		self.assertIsNone(method.default)

	def test_empty_configuration_passes(self):
		self.assertIsNone(validate_in_memory(item_doc(), method="validate"))

	def test_stock_uom_equality_passes_without_conversion(self):
		item = item_doc(
			custom_uom=STOCK_UOM,
			overrides=[{"warehouse": "Stores - C", "uom": STOCK_UOM}],
		)
		self.assertIsNone(validate_in_memory(item, method="validate"))

	def test_valid_global_and_override_uoms_pass(self):
		item = item_doc(
			custom_uom=CUSTOM_UOM,
			overrides=[{"warehouse": "Stores - C", "uom": "Box"}],
			uoms=[
				{"uom": CUSTOM_UOM, "conversion_factor": 12},
				{"uom": "Box", "conversion_factor": 24},
			],
		)
		self.assertIsNone(validate_in_memory(item, method="validate"))

	def test_missing_global_conversion_raises(self):
		with self.assertRaises(InvalidCustomUOMError):
			validate_in_memory(item_doc(custom_uom=CUSTOM_UOM), method="validate")

	def test_non_positive_global_conversion_raises(self):
		for factor in (0, -1):
			with self.subTest(factor=factor), self.assertRaises(InvalidCustomUOMError):
				validate_in_memory(
					item_doc(
						custom_uom=CUSTOM_UOM,
						uoms=[{"uom": CUSTOM_UOM, "conversion_factor": factor}],
					),
					method="validate",
				)

	def test_missing_override_uom_raises_with_warehouse(self):
		with self.assertRaises(InvalidCustomUOMError) as raised:
			validate_in_memory(
				item_doc(overrides=[{"warehouse": "Stores - C", "uom": None}]), method="validate"
			)

		self.assertEqual(raised.exception.warehouse, "Stores - C")

	def test_invalid_override_factor_raises_with_warehouse(self):
		with self.assertRaises(InvalidCustomUOMError) as raised:
			validate_in_memory(
				item_doc(
					overrides=[{"warehouse": "Stores - C", "uom": CUSTOM_UOM}],
					uoms=[{"uom": CUSTOM_UOM, "conversion_factor": 0}],
				),
				method="validate",
			)

		self.assertEqual(raised.exception.warehouse, "Stores - C")

	def test_duplicate_override_warehouses_raise(self):
		with self.assertRaises(frappe.ValidationError):
			validate_in_memory(
				item_doc(
					overrides=[
						{"warehouse": "Stores - C", "uom": CUSTOM_UOM},
						{"warehouse": "Stores - C", "uom": CUSTOM_UOM},
					],
					uoms=[{"uom": CUSTOM_UOM, "conversion_factor": 12}],
				),
				method="validate",
			)


class TestItemOperationalUOMIntegration(IntegrationTestCase):
	def setUp(self):
		self.addCleanup(frappe.db.rollback)
		super().setUp()
		self.stock_uom = fixtures.base_uom()
		self.custom_uom = fixtures.custom_uom()
		self.item_group = fixtures.item_group()

	def make_item(self, factor=None):
		item_code = f"TEST-ITEM-UOM-{frappe.generate_hash(length=10)}"
		item = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": item_code,
				"item_name": item_code,
				"item_group": self.item_group,
				"stock_uom": self.stock_uom,
				"custom_default_uom_warehouse": self.custom_uom,
			}
		)
		if factor is not None:
			item.append("uoms", {"uom": self.custom_uom, "conversion_factor": factor})
		item.insert(ignore_permissions=True)
		return item

	def test_valid_item_configuration_saves(self):
		item = self.make_item(factor=12)
		self.assertTrue(frappe.db.exists("Item", item.name))

	def test_invalid_item_configuration_is_rejected(self):
		for factor in (None, 0, -1):
			with self.subTest(factor=factor), self.assertRaises(InvalidCustomUOMError):
				self.make_item(factor=factor)

	def test_validation_rejects_missing_global_uom_master_after_direct_corruption(self):
		item = self.make_item(factor=12)
		missing_uom = f"_Test SA Missing Validation UOM {frappe.generate_hash(length=8)}"
		conversion_row = frappe.db.get_value(
			"UOM Conversion Detail",
			{"parent": item.name, "parenttype": "Item", "uom": self.custom_uom},
			"name",
		)
		frappe.db.set_value(
			"Item", item.name, "custom_default_uom_warehouse", missing_uom, update_modified=False
		)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "uom", missing_uom, update_modified=False
		)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "conversion_factor", 12, update_modified=False
		)

		with self.assertRaises(InvalidCustomUOMError):
			_validate_item_operational_uoms(frappe.get_doc("Item", item.name))

	def test_validation_rejects_missing_unselected_override_uom_master_after_direct_corruption(self):
		override_uom = fixtures.ensure_uom("_Test SA Validation Override UOM")
		warehouse = fixtures.warehouse()
		item_code = f"TEST-ITEM-UOM-{frappe.generate_hash(length=10)}"
		item = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": item_code,
				"item_name": item_code,
				"item_group": self.item_group,
				"stock_uom": self.stock_uom,
				"custom_default_uom_warehouse": self.custom_uom,
				"uoms": [
					{"uom": self.custom_uom, "conversion_factor": 12},
					{"uom": override_uom, "conversion_factor": 24},
				],
				"custom_warehouse_uoms": [{"warehouse": warehouse, "uom": override_uom}],
			}
		)
		item.insert(ignore_permissions=True)
		missing_uom = f"_Test SA Missing Validation Override UOM {frappe.generate_hash(length=8)}"
		override_row = frappe.db.get_value(
			"Item Warehouse UOM", {"parent": item.name, "warehouse": warehouse}, "name"
		)
		conversion_row = frappe.db.get_value(
			"UOM Conversion Detail",
			{"parent": item.name, "parenttype": "Item", "uom": override_uom},
			"name",
		)
		frappe.db.set_value("Item Warehouse UOM", override_row, "uom", missing_uom, update_modified=False)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "uom", missing_uom, update_modified=False
		)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "conversion_factor", 24, update_modified=False
		)

		with self.assertRaises(InvalidCustomUOMError):
			_validate_item_operational_uoms(frappe.get_doc("Item", item.name))
