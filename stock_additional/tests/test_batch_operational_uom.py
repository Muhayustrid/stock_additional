from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils.number_format import NumberFormat

from stock_additional.tests import fixtures
from stock_additional.uom import ResolvedOperationalUOM


class TestOperationalBatchBalance(IntegrationTestCase):
	def setUp(self):
		self.addCleanup(frappe.db.rollback)
		super().setUp()
		self.stock_uom = fixtures.base_uom()
		self.pack_uom = fixtures.ensure_uom("_Test SA Batch Pack")
		self.box_uom = fixtures.ensure_uom("_Test SA Batch Box")
		self.warehouse_a = self._warehouse("_Test SA Batch A")
		self.warehouse_b = self._warehouse("_Test SA Batch B")
		self.item = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": f"TEST-BATCH-UOM-{frappe.generate_hash(length=10)}",
				"item_name": "Operational Batch Balance Item",
				"item_group": fixtures.item_group(),
				"stock_uom": self.stock_uom,
				"has_batch_no": 1,
				"create_new_batch": 1,
				"custom_default_uom_warehouse": self.pack_uom,
				"uoms": [
					{"uom": self.stock_uom, "conversion_factor": 1},
					{"uom": self.pack_uom, "conversion_factor": 12},
					{"uom": self.box_uom, "conversion_factor": 24},
				],
				"custom_warehouse_uoms": [{"warehouse": self.warehouse_a, "uom": self.box_uom}],
			}
		)
		self.item.insert(ignore_permissions=True)
		self.batch = frappe.get_doc(
			{
				"doctype": "Batch",
				"batch_id": f"TEST-BATCH-UOM-{frappe.generate_hash(length=10)}",
				"item": self.item.name,
			}
		)
		self.batch.insert(ignore_permissions=True)
		frappe.db.set_value("Batch", self.batch.name, "batch_qty", 25, update_modified=False)

	def test_returns_total_and_every_non_empty_warehouse_balance(self):
		from stock_additional.batch import get_operational_batch_balance

		global_resolution = ResolvedOperationalUOM(
			item_code=self.item.name,
			warehouse=None,
			uom=self.pack_uom,
			stock_uom=self.stock_uom,
			conversion_factor=12,
			source="item",
			must_be_whole_number=True,
		)
		box_resolution = ResolvedOperationalUOM(
			item_code=self.item.name,
			warehouse=self.warehouse_a,
			uom=self.box_uom,
			stock_uom=self.stock_uom,
			conversion_factor=24,
			source="warehouse",
			must_be_whole_number=True,
		)
		pack_resolution = ResolvedOperationalUOM(
			item_code=self.item.name,
			warehouse=self.warehouse_b,
			uom=self.pack_uom,
			stock_uom=self.stock_uom,
			conversion_factor=12,
			source="item",
			must_be_whole_number=True,
		)
		warehouse_rows = [
			{"warehouse": self.warehouse_a, "qty": 24},
			{"warehouse": self.warehouse_b, "qty": -1},
			{"warehouse": self.warehouse_b, "qty": 0},
		]

		with (
			patch("stock_additional.batch.get_batch_qty", return_value=warehouse_rows) as get_qty,
			patch("stock_additional.batch.resolve_operational_uoms") as resolve_bulk,
			patch(
				"stock_additional.batch.resolve_operational_uom", return_value=global_resolution
			) as resolve_total,
			patch("stock_additional.quantities.frappe.get_precision", return_value=3),
			patch(
				"frappe.utils.data.get_number_format",
				return_value=NumberFormat.from_string("#,###.##"),
			),
		):
			resolve_bulk.return_value = {
				(self.item.name, self.warehouse_a): box_resolution,
				(self.item.name, self.warehouse_b): pack_resolution,
			}
			result = get_operational_batch_balance(self.batch.name)

		get_qty.assert_called_once_with(
			batch_no=self.batch.name,
			item_code=self.item.name,
			consider_negative_batches=True,
			ignore_reserved_stock=True,
		)
		resolve_total.assert_called_once_with(self.item.name, None)
		resolve_bulk.assert_called_once_with(
			[(self.item.name, self.warehouse_a), (self.item.name, self.warehouse_b)]
		)
		self.assertEqual(
			result,
			{
				"item_code": self.item.name,
				"total": {
					"stock_qty": 25.0,
					"stock_uom": self.stock_uom,
					"operational_qty": 25 / 12,
					"operational_uom": self.pack_uom,
					"display": f"2 {self.pack_uom} + 1 {self.stock_uom} (25 {self.stock_uom})",
				},
				"warehouses": [
					{
						"warehouse": self.warehouse_a,
						"stock_qty": 24.0,
						"stock_uom": self.stock_uom,
						"operational_qty": 1.0,
						"operational_uom": self.box_uom,
						"display": f"1 {self.box_uom} (24 {self.stock_uom})",
					},
					{
						"warehouse": self.warehouse_b,
						"stock_qty": -1.0,
						"stock_uom": self.stock_uom,
						"operational_qty": -1 / 12,
						"operational_uom": self.pack_uom,
						"display": f"-0.083 {self.pack_uom} (-1 {self.stock_uom})",
					},
				],
			},
		)

	def test_checks_batch_read_before_stock_or_resolution_and_does_not_write(self):
		from stock_additional.batch import get_operational_batch_balance

		events = []
		global_resolution = ResolvedOperationalUOM(
			item_code=self.item.name,
			warehouse=None,
			uom=self.pack_uom,
			stock_uom=self.stock_uom,
			conversion_factor=12,
			source="item",
			must_be_whole_number=True,
		)

		class ReadCheckedBatch:
			name = self.batch.name
			item = self.item.name
			batch_qty = 25

			def check_permission(self, permission):
				events.append("read")
				self.permission = permission

		batch = ReadCheckedBatch()
		with (
			patch("stock_additional.batch.frappe.get_doc", return_value=batch),
			patch("stock_additional.batch.get_batch_qty") as get_qty,
			patch("stock_additional.batch.resolve_operational_uom") as resolve_total,
			patch("stock_additional.batch.resolve_operational_uoms") as resolve_bulk,
			patch.object(frappe.db, "set_value", side_effect=AssertionError("endpoint wrote data")),
			patch.object(frappe.db, "commit", side_effect=AssertionError("endpoint committed data")),
			patch("stock_additional.quantities.frappe.get_precision", return_value=3),
			patch(
				"frappe.utils.data.get_number_format",
				return_value=NumberFormat.from_string("#,###.##"),
			),
		):
			get_qty.side_effect = lambda **kwargs: events.append("get_batch_qty") or []
			resolve_total.side_effect = lambda *args: events.append("resolve_total") or global_resolution
			result = get_operational_batch_balance(batch.name)

		self.assertEqual(batch.permission, "read")
		self.assertEqual(events, ["read", "get_batch_qty", "resolve_total"])
		self.assertEqual(result["item_code"], self.item.name)
		self.assertEqual(result["total"]["stock_qty"], 25.0)
		resolve_total.assert_called_once_with(self.item.name, None)
		resolve_bulk.assert_not_called()

	def _warehouse(self, warehouse_name):
		company = frappe.db.get_value("Company", {}, "name")
		parent = frappe.db.get_value("Warehouse", {"is_group": 1}, "name")
		warehouse = frappe.get_doc(
			{
				"doctype": "Warehouse",
				"warehouse_name": f"{warehouse_name} {frappe.generate_hash(length=6)}",
				"company": company,
				"parent_warehouse": parent,
				"is_group": 0,
			}
		)
		warehouse.insert(ignore_permissions=True)
		return warehouse.name
