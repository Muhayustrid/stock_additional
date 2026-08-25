"""Site-independent test fixtures.

The suite must run on any site, including one that has never completed the
ERPNext setup wizard. Master-data names like ``Products`` and ``Nos`` are setup
wizard defaults, not guarantees — depending on them made these tests fail with
``LinkValidationError`` on a bare site while the code under test was fine.

Everything here resolves what already exists, and creates its own named record
only when nothing suitable is found.
"""

import frappe

# App-owned names, used only when the site offers nothing to reuse.
BASE_UOM = "_Test SA Base UOM"
CUSTOM_UOM = "_Test SA Custom UOM"
ITEM_GROUP = "_Test SA Item Group"
WAREHOUSE = "_Test SA Warehouse"


def ensure_uom(uom_name: str) -> str:
	"""Return ``uom_name``, creating the UOM when the site lacks it."""
	if not frappe.db.exists("UOM", uom_name):
		frappe.get_doc({"doctype": "UOM", "uom_name": uom_name}).insert(ignore_permissions=True)
	return uom_name


def base_uom() -> str:
	"""A UOM usable as ``stock_uom``."""
	return ensure_uom(BASE_UOM)


def custom_uom() -> str:
	"""A second UOM, distinct from :func:`base_uom`, for the custom-UOM field."""
	return ensure_uom(CUSTOM_UOM)


def warehouse(company: str | None = None) -> str:
	"""Return a leaf Warehouse, reusing configured site data when available."""
	filters = {"is_group": 0}
	if company:
		filters["company"] = company
	existing = frappe.db.get_value("Warehouse", filters, "name")
	if existing:
		return existing

	company = company or frappe.db.get_value("Company", {}, "name")
	parent = frappe.db.get_value("Warehouse", {"is_group": 1}, "name")
	warehouse_doc = frappe.get_doc(
		{
			"doctype": "Warehouse",
			"warehouse_name": WAREHOUSE,
			"company": company,
			"parent_warehouse": parent,
			"is_group": 0,
		}
	)
	warehouse_doc.insert(ignore_permissions=True)
	return warehouse_doc.name


def item_group() -> str:
	"""Return a leaf Item Group, creating one only if the site has none.

	Reuses whatever the site already has so the fixture stays cheap on a
	configured site, and falls back to its own group on a bare one — where even
	the root group may be absent, so it is created first.
	"""
	existing = frappe.db.get_value("Item Group", {"is_group": 0}, "name")
	if existing:
		return existing

	parent = frappe.db.get_value("Item Group", {"is_group": 1}, "name")
	if not parent:
		root = frappe.get_doc(
			{"doctype": "Item Group", "item_group_name": f"{ITEM_GROUP} Root", "is_group": 1}
		)
		root.flags.ignore_mandatory = True
		root.insert(ignore_permissions=True)
		parent = root.name

	group = frappe.get_doc(
		{
			"doctype": "Item Group",
			"item_group_name": ITEM_GROUP,
			"is_group": 0,
			"parent_item_group": parent,
		}
	)
	group.insert(ignore_permissions=True)
	return group.name
