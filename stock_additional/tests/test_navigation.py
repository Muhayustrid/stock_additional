"""App-owned Workspace and Workspace Sidebar navigation contracts."""

import json
from pathlib import Path

import frappe
from frappe.tests import IntegrationTestCase

SIDEBAR_KEYS = {
	"child",
	"collapsible",
	"icon",
	"indent",
	"keep_closed",
	"label",
	"link_to",
	"link_type",
	"show_arrow",
	"type",
}
EXPECTED_DESTINATIONS = [
	("Item", "Item", "DocType", 0),
	("Operational Stock Balance", "Operational Stock Balance", "Report", 1),
	("Operational Batch Balance", "Operational Batch Balance", "Report", 1),
]


def _sidebar_file() -> Path:
	return Path(frappe.get_app_path("stock_additional")) / "workspace_sidebar" / "stock_additional.json"


def _workspace_file() -> Path:
	return (
		Path(frappe.get_app_path("stock_additional"))
		/ "stock_additional"
		/ "workspace"
		/ "stock_additional"
		/ "stock_additional.json"
	)


def _desktop_icon_file() -> Path:
	return Path(frappe.get_app_path("stock_additional")) / "desktop_icon" / "stock_additional.json"


class TestNavigationJsonFiles(IntegrationTestCase):
	def test_sidebar_exposes_workspace_and_operational_destinations(self):
		data = json.loads(_sidebar_file().read_text())

		self.assertEqual(
			{
				"doctype": data["doctype"],
				"name": data["name"],
				"title": data["title"],
				"app": data["app"],
				"standard": data["standard"],
				"module": data["module"],
			},
			{
				"doctype": "Workspace Sidebar",
				"name": "Stock Additional",
				"title": "Stock Additional",
				"app": "stock_additional",
				"standard": 1,
				"module": "Stock Additional",
			},
		)
		self.assertNotIn("module_onboarding", data)
		self.assertEqual(
			[(item["label"], item["link_to"], item["link_type"]) for item in data["items"]],
			[
				("Home", "Stock Additional", "Workspace"),
				*(destination[:3] for destination in EXPECTED_DESTINATIONS),
			],
		)
		for item in data["items"]:
			self.assertEqual(set(item), SIDEBAR_KEYS)

	def test_desktop_icon_opens_stock_additional_sidebar(self):
		data = json.loads(_desktop_icon_file().read_text())

		self.assertEqual(
			{
				key: data[key]
				for key in (
					"doctype",
					"name",
					"label",
					"icon_type",
					"link_type",
					"link_to",
					"parent_icon",
					"standard",
					"app",
					"hidden",
					"icon",
				)
			},
			{
				"doctype": "Desktop Icon",
				"name": "Stock Additional",
				"label": "Stock Additional",
				"icon_type": "Link",
				"link_type": "Workspace Sidebar",
				"link_to": "Stock Additional",
				"parent_icon": "ERPNext",
				"standard": 1,
				"app": "stock_additional",
				"hidden": 0,
				"icon": "stock",
			},
		)

	def test_workspace_exposes_item_and_operational_reports(self):
		data = json.loads(_workspace_file().read_text())

		self.assertEqual(
			{
				"doctype": data["doctype"],
				"name": data["name"],
				"title": data["title"],
				"label": data["label"],
				"app": data["app"],
				"module": data["module"],
				"public": data["public"],
				"type": data["type"],
			},
			{
				"doctype": "Workspace",
				"name": "Stock Additional",
				"title": "Stock Additional",
				"label": "Stock Additional",
				"app": "stock_additional",
				"module": "Stock Additional",
				"public": 1,
				"type": "Workspace",
			},
		)
		links = [link for link in data["links"] if link["type"] == "Link"]
		self.assertEqual(
			[(link["label"], link["link_to"], link["link_type"], link["is_query_report"]) for link in links],
			EXPECTED_DESTINATIONS,
		)
		content = json.loads(data["content"])
		self.assertEqual(
			[(block["type"], block["data"]) for block in content],
			[("card", {"card_name": "Stock Additional", "col": 12})],
		)


class TestNavigationDatabaseState(IntegrationTestCase):
	def test_desktop_icon_record_belongs_to_app(self):
		row = frappe.db.get_value(
			"Desktop Icon",
			"Stock Additional",
			["app", "standard", "link_type", "link_to", "hidden"],
			as_dict=True,
		)
		self.assertEqual(
			row,
			frappe._dict(
				app="stock_additional",
				standard=1,
				link_type="Workspace Sidebar",
				link_to="Stock Additional",
				hidden=0,
			),
		)

	def test_workspace_record_belongs_to_app(self):
		row = frappe.db.get_value("Workspace", "Stock Additional", ["module", "app", "public"], as_dict=True)
		self.assertEqual(
			row,
			frappe._dict(module="Stock Additional", app="stock_additional", public=1),
		)

	def test_workspace_sidebar_record_belongs_to_app(self):
		row = frappe.db.get_value(
			"Workspace Sidebar", "Stock Additional", ["app", "standard", "module"], as_dict=True
		)
		self.assertEqual(
			row,
			frappe._dict(app="stock_additional", standard=1, module="Stock Additional"),
		)
