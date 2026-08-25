from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils import add_days, today

from stock_additional.tests import fixtures


class TestOperationalTransactionPersistence(IntegrationTestCase):
	def setUp(self):
		self.addCleanup(frappe.db.rollback)
		super().setUp()
		self.stock_uom = fixtures.base_uom()
		self.operational_uom = fixtures.ensure_uom("_Test SA Persistence UOM")
		self.item_group = fixtures.item_group()
		self.company = frappe.db.get_value("Company", {}, "name")
		self.warehouse = fixtures.warehouse(company=self.company)
		self.customer = frappe.db.get_value("Customer", {}, "name")
		self.selling_price_list = frappe.db.get_value("Price List", {"selling": 1}, "name")

	def make_item(self):
		item_code = f"TEST-SA-PERSIST-{frappe.generate_hash(length=10)}"
		item = frappe.get_doc(
			{
				"doctype": "Item",
				"item_code": item_code,
				"item_name": item_code,
				"item_group": self.item_group,
				"stock_uom": self.stock_uom,
				"custom_default_uom_warehouse": self.operational_uom,
				"uoms": [{"uom": self.operational_uom, "conversion_factor": 6}],
			}
		)
		item.insert(ignore_permissions=True)
		return item

	def test_real_sales_order_save_preserves_representable_stock_qty(self):
		item = self.make_item()
		order = frappe.get_doc(
			{
				"doctype": "Sales Order",
				"company": self.company,
				"customer": self.customer,
				"selling_price_list": self.selling_price_list,
				"transaction_date": today(),
				"delivery_date": add_days(today(), 1),
				"items": [
					{
						"item_code": item.name,
						"warehouse": self.warehouse,
						"qty": 1 / 2,
						"uom": self.operational_uom,
						"conversion_factor": 6,
						"stock_qty": 3,
						"rate": 100,
					}
				],
			}
		)

		with patch.object(frappe.db, "get_default", side_effect=self.float_precision):
			order.insert(ignore_permissions=True)

		self.assertEqual(order.items[0].stock_qty, 3)
		self.assertEqual(frappe.db.get_value("Sales Order Item", order.items[0].name, "stock_qty"), 3)

	def float_precision(self, key, *args, **kwargs):
		return 2 if key == "float_precision" else None
