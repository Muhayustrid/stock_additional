import unittest
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.exceptions import InvalidCustomUOMError
from stock_additional.tests import fixtures
from stock_additional.uom import (
	ResolvedOperationalUOM,
	_resolve_item_operational_uom,
	resolve_operational_uom,
	resolve_operational_uoms,
)


def item_doc(
	*,
	stock_uom="Pcs",
	custom_uom=None,
	has_serial_no=0,
	overrides=None,
	uoms=None,
):
	return frappe._dict(
		name="ITEM-1",
		stock_uom=stock_uom,
		has_serial_no=has_serial_no,
		custom_default_uom_warehouse=custom_uom,
		custom_warehouse_uoms=[frappe._dict(row) for row in (overrides or [])],
		uoms=[frappe._dict(row) for row in (uoms or [])],
	)


UOM_METADATA = {
	"Pcs": False,
	"Pack": True,
	"Box": True,
}


def resolve(item, warehouse=None):
	return _resolve_item_operational_uom(item, warehouse, UOM_METADATA)


class TestResolveOperationalUOM(unittest.TestCase):
	def test_warehouse_override_precedes_item_default(self):
		item = item_doc(
			custom_uom="Box",
			overrides=[{"warehouse": "Stores - C", "uom": "Pack"}],
			uoms=[
				{"uom": "Box", "conversion_factor": 24},
				{"uom": "Pack", "conversion_factor": 12},
			],
		)

		self.assertEqual(
			resolve(item, "Stores - C"),
			ResolvedOperationalUOM(
				item_code="ITEM-1",
				warehouse="Stores - C",
				uom="Pack",
				stock_uom="Pcs",
				conversion_factor=12.0,
				source="warehouse",
				must_be_whole_number=True,
			),
		)

	def test_item_default_is_used_without_matching_override(self):
		item = item_doc(
			custom_uom="Box",
			overrides=[{"warehouse": "Stores - C", "uom": "Pack"}],
			uoms=[{"uom": "Box", "conversion_factor": 24}, {"uom": "Pack", "conversion_factor": 12}],
		)

		resolved = resolve(item, "Stores - A")
		self.assertEqual(resolved.source, "item")
		self.assertEqual(resolved.uom, "Box")

	def test_stock_uom_is_used_without_explicit_configuration(self):
		resolved = resolve(item_doc(), "Stores - C")

		self.assertEqual(resolved.uom, "Pcs")
		self.assertEqual(resolved.conversion_factor, 1.0)
		self.assertEqual(resolved.source, "stock")
		self.assertFalse(resolved.must_be_whole_number)

	def test_serialized_item_always_uses_stock_uom(self):
		item = item_doc(
			has_serial_no=1,
			custom_uom="Box",
			overrides=[{"warehouse": "Stores - C", "uom": "Pack"}],
			uoms=[{"uom": "Box", "conversion_factor": 24}, {"uom": "Pack", "conversion_factor": 12}],
		)

		resolved = resolve(item, "Stores - C")

		self.assertEqual(resolved.uom, "Pcs")
		self.assertEqual(resolved.conversion_factor, 1.0)
		self.assertEqual(resolved.source, "stock")

	def test_stock_uom_equality_needs_no_conversion_row(self):
		item = item_doc(custom_uom="Pcs", overrides=[{"warehouse": "Stores - C", "uom": "Pcs"}])

		resolved = resolve(item, "Stores - C")
		self.assertEqual(resolved.conversion_factor, 1.0)
		self.assertEqual(resolved.source, "warehouse")

	def test_invalid_global_factor_fails_before_selection(self):
		item = item_doc(custom_uom="Box", uoms=[{"uom": "Box", "conversion_factor": 0}])

		with self.assertRaises(InvalidCustomUOMError):
			resolve(item, "Stores - C")

	def test_invalid_unselected_override_fails_before_selection(self):
		item = item_doc(
			overrides=[{"warehouse": "Stores - A", "uom": "Box"}],
			uoms=[{"uom": "Box", "conversion_factor": -1}],
		)

		with self.assertRaises(InvalidCustomUOMError):
			resolve(item, "Stores - C")

	def test_invalid_override_contains_warehouse_context(self):
		item = item_doc(
			overrides=[{"warehouse": "Stores - C", "uom": "Box"}],
			uoms=[{"uom": "Box", "conversion_factor": 0}],
		)

		with self.assertRaises(InvalidCustomUOMError) as raised:
			resolve(item, "Stores - C")

		self.assertEqual(raised.exception.warehouse, "Stores - C")
		self.assertIn("Stores - C", str(raised.exception))

	def test_duplicate_warehouses_fail_closed(self):
		item = item_doc(
			overrides=[
				{"warehouse": "Stores - C", "uom": "Pack"},
				{"warehouse": "Stores - C", "uom": "Box"},
			],
			uoms=[{"uom": "Pack", "conversion_factor": 12}, {"uom": "Box", "conversion_factor": 24}],
		)

		with self.assertRaises(frappe.ValidationError):
			resolve(item, "Stores - C")

	def test_missing_override_uom_fails_closed(self):
		item = item_doc(overrides=[{"warehouse": "Stores - C", "uom": None}])

		with self.assertRaises(frappe.ValidationError):
			resolve(item, "Stores - C")

	def test_scalar_resolver_reads_item_by_code(self):
		with patch("stock_additional.uom.frappe.get_doc") as get_doc:
			get_doc.return_value = item_doc(custom_uom="Pcs")
			with patch(
				"stock_additional.uom.frappe.get_all",
				return_value=[{"name": "Pcs", "must_be_whole_number": 0}],
			):
				resolved = resolve_operational_uom("ITEM-1", "Stores - C")

		get_doc.assert_called_once_with("Item", "ITEM-1")
		self.assertEqual(resolved.item_code, "ITEM-1")


class TestBulkResolveOperationalUOM(IntegrationTestCase):
	def setUp(self):
		self.addCleanup(frappe.db.rollback)
		super().setUp()
		stock_uom = fixtures.base_uom()
		custom_uom = fixtures.custom_uom()
		self.override_uom = fixtures.ensure_uom("_Test SA Warehouse UOM")
		self.warehouse = fixtures.warehouse()
		self.item_code = f"TEST-BULK-UOM-{frappe.generate_hash(length=10)}"
		item = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": self.item_code,
				"item_name": self.item_code,
				"item_group": fixtures.item_group(),
				"stock_uom": stock_uom,
				"custom_default_uom_warehouse": custom_uom,
				"uoms": [
					{"uom": custom_uom, "conversion_factor": 12},
					{"uom": self.override_uom, "conversion_factor": 24},
				],
				"custom_warehouse_uoms": [{"warehouse": self.warehouse, "uom": self.override_uom}],
			}
		)
		item.insert(ignore_permissions=True)

	def test_bulk_deduplicates_and_matches_scalar_with_four_queries(self):
		pairs = [(self.item_code, self.warehouse)]
		pairs.extend((self.item_code, f"Stores - {index}") for index in range(9))
		pairs.extend([pairs[0], pairs[1]])
		for doctype in ("Item", "Item Warehouse UOM", "UOM Conversion Detail", "UOM"):
			frappe.db.get_table_columns(doctype)

		with self.assertQueryCount(4):
			bulk = resolve_operational_uoms(pairs)

		self.assertEqual(len(bulk), 10)
		for pair in pairs[:10]:
			self.assertEqual(bulk[pair], resolve_operational_uom(*pair))

	def test_scalar_reads_fresh_conversion_state_after_item_cache_warmup(self):
		frappe.get_cached_doc("Item", self.item_code)
		row_name = frappe.db.get_value(
			"UOM Conversion Detail",
			{"parent": self.item_code, "parenttype": "Item", "uom": fixtures.custom_uom()},
			"name",
		)
		frappe.db.set_value("UOM Conversion Detail", row_name, "conversion_factor", 0, update_modified=False)

		with self.assertRaises(InvalidCustomUOMError):
			resolve_operational_uom(self.item_code, "Stores - C")

	def test_scalar_rejects_missing_global_uom_master_after_direct_corruption(self):
		missing_uom = f"_Test SA Missing UOM {frappe.generate_hash(length=8)}"
		conversion_row = frappe.db.get_value(
			"UOM Conversion Detail",
			{"parent": self.item_code, "parenttype": "Item", "uom": fixtures.custom_uom()},
			"name",
		)
		frappe.db.set_value(
			"Item", self.item_code, "custom_default_uom_warehouse", missing_uom, update_modified=False
		)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "uom", missing_uom, update_modified=False
		)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "conversion_factor", 12, update_modified=False
		)

		with self.assertRaises(InvalidCustomUOMError):
			resolve_operational_uom(self.item_code, "Stores - C")

	def test_bulk_rejects_missing_unselected_override_uom_master_with_four_queries(self):
		missing_uom = f"_Test SA Missing Override UOM {frappe.generate_hash(length=8)}"
		override_row = frappe.db.get_value(
			"Item Warehouse UOM", {"parent": self.item_code, "warehouse": self.warehouse}, "name"
		)
		conversion_row = frappe.db.get_value(
			"UOM Conversion Detail",
			{"parent": self.item_code, "parenttype": "Item", "uom": self.override_uom},
			"name",
		)
		frappe.db.set_value("Item Warehouse UOM", override_row, "uom", missing_uom, update_modified=False)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "uom", missing_uom, update_modified=False
		)
		frappe.db.set_value(
			"UOM Conversion Detail", conversion_row, "conversion_factor", 12, update_modified=False
		)
		frappe.db.get_table_columns("Item")
		frappe.db.get_table_columns("Item Warehouse UOM")
		frappe.db.get_table_columns("UOM Conversion Detail")
		frappe.db.get_table_columns("UOM")

		with self.assertQueryCount(4), self.assertRaises(InvalidCustomUOMError):
			resolve_operational_uoms([(self.item_code, "Stores - elsewhere")])
