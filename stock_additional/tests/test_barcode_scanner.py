import unittest
from unittest.mock import Mock, call, patch

import frappe
from frappe.tests import IntegrationTestCase

from stock_additional.overrides.barcode_scanner import custom_scan_barcode


class TestCustomScanBarcode(unittest.TestCase):
    @patch("stock_additional.overrides.barcode_scanner.resolve_item_custom_uom")
    @patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
    def test_delegates_to_core_first(self, core_scan, resolve):
        parent = Mock()
        parent.attach_mock(core_scan, "core_scan")
        parent.attach_mock(resolve, "resolve")

        core_scan.return_value = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
        resolve.return_value = None

        result = custom_scan_barcode("BATCH-1", {"company": "Company"})

        self.assertEqual(
            parent.mock_calls,
            [
                call.core_scan("BATCH-1", {"company": "Company"}),
                call.resolve("ITEM-1"),
            ],
        )
        self.assertEqual(result, core_scan.return_value)

    @patch("stock_additional.overrides.barcode_scanner.resolve_item_custom_uom")
    @patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
    def test_non_batch_result_is_untouched(self, core_scan, resolve):
        core_result = {"item_code": "ITEM-1", "barcode": "CODE", "uom": None}
        core_scan.return_value = core_result

        result = custom_scan_barcode("CODE")

        resolve.assert_not_called()
        self.assertIs(result, core_result)

    @patch("stock_additional.overrides.barcode_scanner.resolve_item_custom_uom")
    @patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
    def test_batch_result_missing_item_code_bypasses_resolver(self, core_scan, resolve):
        core_result = {"batch_no": "BATCH-1", "warehouse": "Stores - C"}
        core_scan.return_value = core_result

        result = custom_scan_barcode("BATCH-1")

        resolve.assert_not_called()
        self.assertIs(result, core_result)
        self.assertEqual(core_result, {"batch_no": "BATCH-1", "warehouse": "Stores - C"})

    @patch("stock_additional.overrides.barcode_scanner.resolve_item_custom_uom")
    @patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
    def test_valid_batch_enriches_a_copy(self, core_scan, resolve):
        core_result = {
            "item_code": "ITEM-1",
            "batch_no": "BATCH-1",
            "warehouse": "Stores - C",
            "extra_meta": "preserved",
        }
        core_scan.return_value = core_result
        resolve.return_value = type(
            "Resolved", (), {"uom": "Carton", "conversion_factor": 1000.0}
        )()

        result = custom_scan_barcode("BATCH-1")

        self.assertEqual(
            result,
            {
                "item_code": "ITEM-1",
                "batch_no": "BATCH-1",
                "warehouse": "Stores - C",
                "extra_meta": "preserved",
                "uom": "Carton",
                "conversion_factor": 1000.0,
            },
        )
        self.assertNotIn("uom", core_result)
        self.assertNotIn("conversion_factor", core_result)
        self.assertIsNot(result, core_result)

    @patch("stock_additional.overrides.barcode_scanner.resolve_item_custom_uom")
    @patch("stock_additional.overrides.barcode_scanner.original_scan_barcode")
    def test_rejection_does_not_mutate_core_result(self, core_scan, resolve):
        core_result = {"item_code": "ITEM-1", "batch_no": "BATCH-1"}
        snapshot = dict(core_result)
        core_scan.return_value = core_result
        resolve.side_effect = frappe.ValidationError("invalid conversion")

        with self.assertRaises(frappe.ValidationError):
            custom_scan_barcode("BATCH-1")

        self.assertEqual(core_result, snapshot)


class TestBatchScanIntegration(IntegrationTestCase):
    def setUp(self):
        super().setUp()
        self._scan_values = []
        self._ensure_uom("Gram")
        self._ensure_uom("Carton")

        self.item_code = f"TEST-SCAN-ITEM-{frappe.generate_hash(length=10)}"
        self.item = frappe.get_doc(
            {
                "doctype": "Item",
                "item_code": self.item_code,
                "item_name": self.item_code,
                "item_group": "Products",
                "stock_uom": "Gram",
                "has_batch_no": 1,
                "create_new_batch": 1,
                "custom_default_uom_warehouse": "Carton",
                "uoms": [
                    {"uom": "Gram", "conversion_factor": 1.0},
                    {"uom": "Carton", "conversion_factor": 1000.0},
                ],
            }
        )
        self.item.insert(ignore_permissions=True)

        self.batch = frappe.get_doc(
            {
                "doctype": "Batch",
                "batch_id": f"TEST-SCAN-BATCH-{frappe.generate_hash(length=10)}",
                "item": self.item_code,
            }
        )
        self.batch.insert(ignore_permissions=True)
        self._remember_scan_value(self.batch.name)

    def tearDown(self):
        for value in self._scan_values:
            frappe.cache().delete_value(f"erpnext:barcode_scan:{value}")
        super().tearDown()

    def test_batch_scan_uses_custom_uom_factor(self):
        data = custom_scan_barcode(self.batch.name)
        self.assertEqual(data["batch_no"], self.batch.name)
        self.assertEqual(data["item_code"], self.item_code)
        self.assertEqual(data["uom"], "Carton")
        self.assertEqual(data["conversion_factor"], 1000.0)

    def test_empty_custom_uom_passes_core_result_through(self):
        self._set_item_custom_uom(None)

        data = custom_scan_barcode(self.batch.name)

        self.assertEqual(data["batch_no"], self.batch.name)
        self.assertEqual(data["item_code"], self.item_code)
        self.assertNotIn("uom", data)
        self.assertNotIn("conversion_factor", data)

    def test_stock_uom_passes_core_result_through(self):
        self._set_item_custom_uom("Gram")

        data = custom_scan_barcode(self.batch.name)

        self.assertEqual(data["batch_no"], self.batch.name)
        self.assertNotIn("uom", data)
        self.assertNotIn("conversion_factor", data)

    def test_non_batch_scan_passes_core_result_through(self):
        barcode = f"TEST-SCAN-BARCODE-{frappe.generate_hash(length=10)}"
        self._remember_scan_value(barcode)
        frappe.get_doc(
            {
                "doctype": "Item Barcode",
                "parent": self.item_code,
                "parenttype": "Item",
                "parentfield": "barcodes",
                "barcode": barcode,
            }
        ).insert(ignore_permissions=True)

        data = custom_scan_barcode(barcode)

        self.assertEqual(data["barcode"], barcode)
        self.assertEqual(data["item_code"], self.item_code)
        self.assertNotIn("conversion_factor", data)

    def test_missing_conversion_factor_raises_before_returning(self):
        frappe.db.delete(
            "UOM Conversion Detail",
            {"parent": self.item_code, "parenttype": "Item", "uom": "Carton"},
        )

        with self.assertRaises(frappe.ValidationError):
            custom_scan_barcode(self.batch.name)

    def test_zero_conversion_factor_raises_before_returning(self):
        self._set_conversion_factor(0)

        with self.assertRaises(frappe.ValidationError):
            custom_scan_barcode(self.batch.name)

    def test_negative_conversion_factor_raises_before_returning(self):
        self._set_conversion_factor(-1)

        with self.assertRaises(frappe.ValidationError):
            custom_scan_barcode(self.batch.name)

    def _remember_scan_value(self, value):
        self._scan_values.append(value)
        frappe.cache().delete_value(f"erpnext:barcode_scan:{value}")

    def _set_item_custom_uom(self, value):
        frappe.db.set_value(
            "Item",
            self.item_code,
            "custom_default_uom_warehouse",
            value,
            update_modified=False,
        )
        frappe.cache().delete_value(f"erpnext:barcode_scan:{self.batch.name}")

    def _set_conversion_factor(self, value):
        row_name = frappe.db.get_value(
            "UOM Conversion Detail",
            {"parent": self.item_code, "parenttype": "Item", "uom": "Carton"},
            "name",
        )
        frappe.db.set_value(
            "UOM Conversion Detail", row_name, "conversion_factor", value, update_modified=False
        )
        frappe.cache().delete_value(f"erpnext:barcode_scan:{self.batch.name}")

    @staticmethod
    def _ensure_uom(uom_name):
        if not frappe.db.exists("UOM", uom_name):
            frappe.get_doc({"doctype": "UOM", "uom_name": uom_name}).insert(
                ignore_permissions=True
            )
