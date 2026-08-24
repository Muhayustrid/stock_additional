import unittest

import frappe

from stock_additional.quantities import (
	calculate_count_stock_qty,
	format_operational_qty,
	to_operational_qty,
	to_stock_qty,
)
from stock_additional.uom import ResolvedOperationalUOM


def resolved(
	*, uom="Pack", stock_uom="Pcs", conversion_factor=12, must_be_whole_number=True, warehouse="Stores - C"
):
	return ResolvedOperationalUOM(
		item_code="ITEM-1",
		warehouse=warehouse,
		uom=uom,
		stock_uom=stock_uom,
		conversion_factor=conversion_factor,
		source="warehouse",
		must_be_whole_number=must_be_whole_number,
	)


class TestOperationalQuantities(unittest.TestCase):
	def test_converts_operational_qty_to_stock_qty(self):
		self.assertEqual(to_stock_qty(2, resolved()), 24)

	def test_converts_stock_qty_to_operational_qty(self):
		self.assertEqual(to_operational_qty(25, resolved()), 25 / 12)

	def test_formats_zero_whole_number_balance(self):
		self.assertEqual(format_operational_qty(0, resolved()), "0 Pack (0 Pcs)")

	def test_formats_positive_exact_multiple(self):
		self.assertEqual(format_operational_qty(24, resolved()), "2 Pack (24 Pcs)")

	def test_formats_positive_mixed_balance(self):
		self.assertEqual(format_operational_qty(25, resolved()), "2 Pack + 1 Pcs (25 Pcs)")

	def test_formats_fractional_uom_balance(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		self.assertEqual(format_operational_qty(2500, kilogram), "2.500 Kg (2,500 Gram)")

	def test_formats_negative_balance_as_decimal_operational_qty(self):
		self.assertEqual(format_operational_qty(-25, resolved()), "-2.083 Pack (-25 Pcs)")

	def test_formats_stock_uom_equality(self):
		pcs = resolved(uom="Pcs", stock_uom="Pcs", conversion_factor=1, must_be_whole_number=False)
		self.assertEqual(format_operational_qty(25, pcs), "25 Pcs (25 Pcs)")

	def test_calculates_whole_number_count(self):
		self.assertEqual(calculate_count_stock_qty(resolved(), full_units=2, loose_stock_qty=1), 25)

	def test_rejects_fractional_full_units(self):
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(resolved(), full_units=2.5, loose_stock_qty=1)

	def test_rejects_negative_loose_quantity(self):
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(resolved(), full_units=2, loose_stock_qty=-1)

	def test_rejects_loose_quantity_equal_to_factor(self):
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(resolved(), full_units=2, loose_stock_qty=12)

	def test_rejects_operational_input_for_whole_number_uom(self):
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(resolved(), operational_qty=2)

	def test_uses_operational_input_for_fractional_uom(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		self.assertEqual(calculate_count_stock_qty(kilogram, operational_qty=2.5), 2500)

	def test_rejects_full_units_for_fractional_uom(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(kilogram, full_units=2, loose_stock_qty=1)
