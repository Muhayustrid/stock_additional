from pathlib import Path

import frappe
from frappe import _

SCANNER_METHOD = "erpnext.stock.utils.scan_barcode"
BAKERY_SCANNER = "bakery_manufacturing.overrides.barcode_scanner.custom_scan_barcode"


def _target_scanner_exists() -> bool:
	return Path(frappe.get_app_path("stock_additional", "overrides", "barcode_scanner.py")).is_file()


def _bakery_registers_scanner() -> bool:
	if "bakery_manufacturing" not in frappe.get_installed_apps():
		return False

	providers = frappe.get_hooks(
		"override_whitelisted_methods",
		app_name="bakery_manufacturing",
	).get(SCANNER_METHOD, [])
	return BAKERY_SCANNER in providers


def before_install() -> None:
	if _target_scanner_exists() and _bakery_registers_scanner():
		frappe.throw(
			_("Install the inactive stock_additional shell before deploying the barcode cutover release.")
		)
