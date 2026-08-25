import inspect
import unittest
from dataclasses import asdict
from unittest.mock import MagicMock, patch

import frappe

from stock_additional.api import (
	_get_permission_checked_resolution,
	get_operational_count,
	get_operational_uom,
)
from stock_additional.tests.test_operational_quantities import resolved


class TestOperationalAPI(unittest.TestCase):
	def test_permission_checked_resolution_reads_item_and_warehouse(self):
		item = MagicMock()
		warehouse = MagicMock()
		resolution = resolved()
		with (
			patch("stock_additional.api.frappe.get_doc", side_effect=[item, warehouse]) as get_doc,
			patch("stock_additional.api.resolve_operational_uom", return_value=resolution) as resolver,
		):
			result = _get_permission_checked_resolution("ITEM-1", "Stores - C")

		get_doc.assert_any_call("Item", "ITEM-1")
		get_doc.assert_any_call("Warehouse", "Stores - C")
		item.check_permission.assert_called_once_with("read")
		warehouse.check_permission.assert_called_once_with("read")
		resolver.assert_called_once_with("ITEM-1", "Stores - C")
		self.assertEqual(result, resolution)

	def test_permission_checked_resolution_skips_absent_warehouse(self):
		item = MagicMock()
		resolution = resolved(warehouse=None)
		with (
			patch("stock_additional.api.frappe.get_doc", return_value=item) as get_doc,
			patch("stock_additional.api.resolve_operational_uom", return_value=resolution),
		):
			_get_permission_checked_resolution("ITEM-1", None)

		get_doc.assert_called_once_with("Item", "ITEM-1")
		item.check_permission.assert_called_once_with("read")

	def test_get_operational_uom_returns_resolver_dataclass(self):
		resolution = resolved()
		with patch("stock_additional.api._get_permission_checked_resolution", return_value=resolution):
			result = get_operational_uom("ITEM-1", "Stores - C")

		self.assertEqual(result, asdict(resolution))

	def test_get_operational_count_returns_stock_qty_and_display(self):
		resolution = resolved()
		with (
			patch("stock_additional.api._get_permission_checked_resolution", return_value=resolution),
			patch("stock_additional.quantities.frappe.get_precision", return_value=3),
		):
			result = get_operational_count("ITEM-1", "Stores - C", full_units=2, loose_stock_qty=1)

		self.assertEqual(result, {"stock_qty": 25, "display": "2 Pack + 1 Pcs (25 Pcs)"})

	def test_get_operational_count_rejects_missing_count_inputs(self):
		with patch("stock_additional.api._get_permission_checked_resolution", return_value=resolved()):
			with self.assertRaises(frappe.ValidationError):
				get_operational_count("ITEM-1", "Stores - C")

	def test_get_operational_count_rejects_invalid_loose_quantity(self):
		with patch("stock_additional.api._get_permission_checked_resolution", return_value=resolved()):
			with self.assertRaises(frappe.ValidationError):
				get_operational_count("ITEM-1", "Stores - C", full_units=2, loose_stock_qty=12)

	def test_methods_are_get_only_and_keep_public_signatures(self):
		self.assertEqual(list(inspect.signature(get_operational_uom).parameters), ["item_code", "warehouse"])
		self.assertEqual(
			list(inspect.signature(get_operational_count).parameters),
			["item_code", "warehouse", "operational_qty", "full_units", "loose_stock_qty"],
		)
		self.assertIn(get_operational_uom, frappe.whitelisted)
		self.assertIn(get_operational_count, frappe.whitelisted)
		self.assertEqual(frappe.allowed_http_methods_for_whitelisted_func[get_operational_uom], ["GET"])
		self.assertEqual(frappe.allowed_http_methods_for_whitelisted_func[get_operational_count], ["GET"])
