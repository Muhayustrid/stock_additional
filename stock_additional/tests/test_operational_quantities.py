import math
import unittest
from unittest.mock import patch

import frappe
from frappe.utils.number_format import NumberFormat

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


def format_at_precision(stock_qty, resolution, precision=3):
	with (
		patch("stock_additional.quantities.frappe.get_precision", return_value=precision),
		patch(
			"frappe.utils.data.get_number_format",
			return_value=NumberFormat.from_string("#,###.##"),
		),
	):
		return format_operational_qty(stock_qty, resolution)


class TestOperationalQuantities(unittest.TestCase):
	def test_converts_operational_qty_to_stock_qty(self):
		self.assertEqual(to_stock_qty(2, resolved()), 24)

	def test_converts_stock_qty_to_operational_qty(self):
		self.assertEqual(to_operational_qty(25, resolved()), 25 / 12)

	def test_formats_zero_whole_number_balance(self):
		self.assertEqual(format_at_precision(0, resolved()), "0 Pack (0 Pcs)")

	def test_formats_positive_exact_multiple(self):
		self.assertEqual(format_at_precision(24, resolved()), "2 Pack (24 Pcs)")

	def test_formats_positive_mixed_balance(self):
		self.assertEqual(format_at_precision(25, resolved()), "2 Pack + 1 Pcs (25 Pcs)")

	def test_formats_fractional_uom_balance(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		self.assertEqual(format_at_precision(2500, kilogram), "2.500 Kg (2,500 Gram)")

	def test_formats_negative_balance_as_decimal_operational_qty(self):
		self.assertEqual(format_at_precision(-25, resolved()), "-2.083 Pack (-25 Pcs)")

	def test_formats_stock_uom_equality(self):
		pcs = resolved(uom="Pcs", stock_uom="Pcs", conversion_factor=1, must_be_whole_number=False)
		self.assertEqual(format_at_precision(25, pcs), "25 Pcs (25 Pcs)")

	def test_honors_actual_field_precision(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		self.assertEqual(format_at_precision(2500, kilogram, precision=2), "2.50 Kg (2,500 Gram)")

	def test_preserves_positive_raw_remainder_before_formatting(self):
		self.assertEqual(format_at_precision(12.0004, resolved()), "1 Pack + 0 Pcs (12 Pcs)")

	def test_calculates_whole_number_count(self):
		self.assertEqual(calculate_count_stock_qty(resolved(), full_units=2, loose_stock_qty=1), 25)

	def test_rejects_missing_whole_number_count_inputs(self):
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(resolved())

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

	def test_rejects_invalid_conversion_factors(self):
		for conversion_factor in (0, -1, math.inf, math.nan):
			with self.subTest(conversion_factor=conversion_factor), self.assertRaises(frappe.ValidationError):
				to_stock_qty(2, resolved(conversion_factor=conversion_factor))

	def test_uses_operational_input_for_fractional_uom(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		self.assertEqual(calculate_count_stock_qty(kilogram, operational_qty=2.5), 2500)

	def test_rejects_missing_fractional_operational_input(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(kilogram)

	def test_rejects_full_units_for_fractional_uom(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(kilogram, full_units=2, loose_stock_qty=1)

	def test_rejects_fractional_count_mixed_with_full_units(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(kilogram, operational_qty=2, full_units=1)

	def test_rejects_fractional_count_mixed_with_loose_quantity(self):
		kilogram = resolved(uom="Kg", stock_uom="Gram", conversion_factor=1000, must_be_whole_number=False)
		with self.assertRaises(frappe.ValidationError):
			calculate_count_stock_qty(kilogram, operational_qty=2, loose_stock_qty=1)
