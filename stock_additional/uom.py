from dataclasses import dataclass

import frappe
from frappe.utils import flt

from stock_additional.exceptions import InvalidCustomUOMError


@dataclass(frozen=True)
class ResolvedCustomUOM:
	uom: str
	conversion_factor: float


def resolve_custom_uom(item) -> ResolvedCustomUOM | None:
	custom_uom = item.get("custom_default_uom_warehouse")
	if not custom_uom or custom_uom == item.stock_uom:
		return None

	row = next((row for row in item.get("uoms", []) if row.uom == custom_uom), None)
	factor = flt(row.conversion_factor) if row else 0.0
	if factor <= 0:
		raise InvalidCustomUOMError(
			item.name,
			custom_uom,
			"missing" if row is None else "non_positive",
		)

	return ResolvedCustomUOM(custom_uom, factor)


def resolve_item_custom_uom(item_code: str) -> ResolvedCustomUOM | None:
	item = frappe.get_doc("Item", item_code)
	return resolve_custom_uom(item)


def validate_item_custom_uom(item, method=None) -> None:
	resolve_custom_uom(item)
