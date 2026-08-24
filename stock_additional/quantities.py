import math

import frappe
from frappe.utils import flt, fmt_money

from stock_additional.uom import ResolvedOperationalUOM


def _number(value, label):
	try:
		number = float(value)
	except TypeError, ValueError:
		raise frappe.ValidationError(f"{label} must be a number.")
	if not math.isfinite(number):
		raise frappe.ValidationError(f"{label} must be a finite number.")
	return number


def _factor(resolved: ResolvedOperationalUOM) -> float:
	factor = _number(resolved.conversion_factor, "Conversion factor")
	if factor <= 0:
		raise frappe.ValidationError("Conversion factor must be positive.")
	return factor


def to_stock_qty(operational_qty: float, resolved: ResolvedOperationalUOM) -> float:
	return _number(operational_qty, "Operational quantity") * _factor(resolved)


def to_operational_qty(stock_qty: float, resolved: ResolvedOperationalUOM) -> float:
	return _number(stock_qty, "Stock quantity") / _factor(resolved)


def _quantity_precision() -> int:
	return frappe.get_precision("Stock Entry Detail", "qty")


def _format_number(value: float) -> str:
	precision = _quantity_precision()
	if precision == 3:
		return fmt_money(value, precision=precision, format="#,###.###")
	return fmt_money(value, precision=precision)


def _format_stock_qty(value: float) -> str:
	text = _format_number(value)
	if "." in text:
		text = text.rstrip("0").rstrip(".")
	return text


def _format_operational_decimal(value: float) -> str:
	return _format_number(value)


def format_operational_qty(stock_qty: float, resolved: ResolvedOperationalUOM) -> str:
	stock_qty = _number(stock_qty, "Stock quantity")
	_factor(resolved)
	stock_display = _format_stock_qty(stock_qty)

	if stock_qty == 0 or resolved.uom == resolved.stock_uom or not resolved.must_be_whole_number:
		operational_display = (
			_format_stock_qty(stock_qty)
			if stock_qty == 0 or resolved.uom == resolved.stock_uom
			else _format_operational_decimal(to_operational_qty(stock_qty, resolved))
		)
		return f"{operational_display} {resolved.uom} ({stock_display} {resolved.stock_uom})"

	if stock_qty > 0:
		factor = _factor(resolved)
		full_units = math.floor(stock_qty / factor)
		loose = stock_qty - full_units * factor
		full_display = _format_stock_qty(full_units)
		if loose > 0:
			loose_display = _format_stock_qty(flt(loose, _quantity_precision()))
			return f"{full_display} {resolved.uom} + {loose_display} {resolved.stock_uom} ({stock_display} {resolved.stock_uom})"
		return f"{full_display} {resolved.uom} ({stock_display} {resolved.stock_uom})"

	return f"{_format_operational_decimal(to_operational_qty(stock_qty, resolved))} {resolved.uom} ({stock_display} {resolved.stock_uom})"


def calculate_count_stock_qty(
	resolved: ResolvedOperationalUOM,
	operational_qty: float | None = None,
	full_units: float | None = None,
	loose_stock_qty: float | None = None,
) -> float:
	factor = _factor(resolved)
	if resolved.must_be_whole_number:
		if operational_qty is not None:
			raise frappe.ValidationError(
				"Whole-number UOM counts require full units and loose stock quantity."
			)
		if full_units is None and loose_stock_qty is None:
			raise frappe.ValidationError(
				"Whole-number UOM counts require full units and loose stock quantity."
			)
		full_units = 0 if full_units is None else _number(full_units, "Full units")
		loose_stock_qty = 0 if loose_stock_qty is None else _number(loose_stock_qty, "Loose stock quantity")
		if full_units < 0 or not full_units.is_integer():
			raise frappe.ValidationError("Full units must be a non-negative integer.")
		if loose_stock_qty < 0 or loose_stock_qty >= factor:
			raise frappe.ValidationError(
				"Loose stock quantity must be at least zero and less than the conversion factor."
			)
		return full_units * factor + loose_stock_qty

	if full_units is not None or loose_stock_qty is not None or operational_qty is None:
		raise frappe.ValidationError("Fractional UOM counts require operational quantity.")
	return to_stock_qty(operational_qty, resolved)
