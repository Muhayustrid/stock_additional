import inspect
import unittest

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.uom import resolve_item_custom_uom, validate_item_custom_uom


def item_doc(*, custom_uom=None, uoms=None):
	return frappe._dict(
		name="ITEM-1",
		stock_uom="Gram",
		custom_default_uom_warehouse=custom_uom,
		uoms=[frappe._dict(row) for row in (uoms or [])],
	)


class TestValidateItemCustomUOM(unittest.TestCase):
	def test_validator_has_optional_method_default(self):
		method = inspect.signature(validate_item_custom_uom).parameters["method"]
		self.assertIsNone(method.default)

	def test_empty_custom_uom_passes(self):
		self.assertIsNone(validate_item_custom_uom(item_doc(), method="validate"))

	def test_stock_uom_equality_passes_without_conversion(self):
		self.assertIsNone(validate_item_custom_uom(item_doc(custom_uom="Gram"), method="validate"))

	def test_valid_differing_uom_passes(self):
		self.assertIsNone(
			validate_item_custom_uom(
				item_doc(
					custom_uom="Carton",
					uoms=[{"uom": "Carton", "conversion_factor": 1000}],
				),
				method="validate",
			)
		)

	def test_missing_differing_conversion_raises(self):
		with self.assertRaises(frappe.ValidationError):
			validate_item_custom_uom(item_doc(custom_uom="Carton"), method="validate")


def make_test_uom(uom_name: str):
	if not frappe.db.exists("UOM", uom_name):
		frappe.get_doc({"doctype": "UOM", "uom_name": uom_name}).insert()


def make_valid_item(*, custom_uom=None, factor=1.0):
	if custom_uom:
		make_test_uom(custom_uom)
	make_test_uom("Gram")

	item_code = f"TEST-ITEM-{frappe.generate_hash(length=10)}"
	item = frappe.get_doc(
		{
			"doctype": "Item",
			"item_code": item_code,
			"item_name": item_code,
			"item_group": "Products",
			"stock_uom": "Gram",
			"custom_default_uom_warehouse": custom_uom,
		}
	)
	if custom_uom and custom_uom != "Gram":
		item.append("uoms", {"uom": custom_uom, "conversion_factor": factor})
	item.insert()
	return item


class TestItemCustomUOMIntegration(IntegrationTestCase):
	def test_valid_document_saves(self):
		item_empty = make_valid_item()
		self.assertTrue(frappe.db.exists("Item", item_empty.name))

		item_stock_uom = make_valid_item(custom_uom="Gram")
		self.assertTrue(frappe.db.exists("Item", item_stock_uom.name))

		item_differing = make_valid_item(custom_uom="Carton", factor=12)
		self.assertTrue(frappe.db.exists("Item", item_differing.name))

	def test_invalid_document_saves_rejected(self):
		# NOTE: Rejection depends on Task 3 hook registration in hooks.py.
		make_test_uom("Carton")

		with self.assertRaises(frappe.ValidationError):
			make_valid_item(custom_uom="Carton", factor=0)

		with self.assertRaises(frappe.ValidationError):
			make_valid_item(custom_uom="Carton", factor=-1)

		code_missing = f"TEST-ITEM-{frappe.generate_hash(length=10)}"
		item_missing = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": code_missing,
				"item_name": code_missing,
				"item_group": "Products",
				"stock_uom": "Gram",
				"custom_default_uom_warehouse": "Carton",
			}
		)
		with self.assertRaises(frappe.ValidationError):
			item_missing.insert()

	def test_resolve_item_custom_uom_reads_fresh_db_state(self):
		item = make_valid_item(custom_uom="Carton", factor=12)
		uom_row_name = item.uoms[0].name

		# Warm up cached doc
		frappe.get_cached_doc("Item", item.name)

		# Corrupt DB: zero factor
		frappe.db.set_value(
			"UOM Conversion Detail",
			uom_row_name,
			"conversion_factor",
			0,
			update_modified=False,
		)
		with self.assertRaises(frappe.ValidationError):
			resolve_item_custom_uom(item.name)

		# Corrupt DB: negative factor
		frappe.db.set_value(
			"UOM Conversion Detail",
			uom_row_name,
			"conversion_factor",
			-1,
			update_modified=False,
		)
		with self.assertRaises(frappe.ValidationError):
			resolve_item_custom_uom(item.name)

		# Corrupt DB: missing child row
		frappe.db.delete("UOM Conversion Detail", uom_row_name)
		with self.assertRaises(frappe.ValidationError):
			resolve_item_custom_uom(item.name)
