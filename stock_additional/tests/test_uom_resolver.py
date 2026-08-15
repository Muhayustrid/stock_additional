import unittest

import frappe

from stock_additional.uom import resolve_custom_uom


def item_doc(*, custom_uom=None, uoms=None):
    return frappe._dict(
        name="ITEM-1",
        stock_uom="Gram",
        custom_default_uom_warehouse=custom_uom,
        uoms=[frappe._dict(row) for row in (uoms or [])],
    )


class TestResolveCustomUOM(unittest.TestCase):
    def test_empty_custom_uom_passes_through(self):
        item = item_doc()
        self.assertIsNone(resolve_custom_uom(item))

    def test_stock_uom_passes_without_conversion_row(self):
        item = item_doc(custom_uom="Gram")
        self.assertIsNone(resolve_custom_uom(item))

    def test_valid_conversion_returns_uom_and_factor(self):
        item = item_doc(
            custom_uom="Carton",
            uoms=[{"uom": "Carton", "conversion_factor": 1000}],
        )
        resolved = resolve_custom_uom(item)
        self.assertEqual(resolved.uom, "Carton")
        self.assertEqual(resolved.conversion_factor, 1000.0)

    def test_missing_conversion_fails_closed(self):
        item = item_doc(custom_uom="Carton")
        with self.assertRaises(frappe.ValidationError):
            resolve_custom_uom(item)

    def test_zero_and_negative_conversion_fail_closed(self):
        for factor in (0, -1):
            with self.subTest(factor=factor):
                item = item_doc(
                    custom_uom="Carton",
                    uoms=[{"uom": "Carton", "conversion_factor": factor}],
                )
                with self.assertRaises(frappe.ValidationError):
                    resolve_custom_uom(item)
