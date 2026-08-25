app_name = "stock_additional"
app_title = "Stock Additional"
app_publisher = "ITJURI"
app_description = "ERPNext extensions for stock scanning and inventory workflows"
app_email = "ropierpnext@gmail.com"
app_license = "mit"

# Apps
# ------------------

required_apps = ["erpnext"]
before_install = "stock_additional.install.before_install"

override_whitelisted_methods = {
	"erpnext.stock.utils.scan_barcode": "stock_additional.overrides.barcode_scanner.custom_scan_barcode",
}

doc_events = {
	"Item": {
		"validate": "stock_additional.uom.validate_item_operational_uoms",
	},
}

fixtures = [
	{
		"dt": "Custom Field",
		"filters": [["name", "=", "Item-custom_default_uom_warehouse"]],
	},
	{
		"dt": "Custom Field",
		"filters": [["name", "=", "Item-custom_warehouse_uoms"]],
	},
]

TRANSACTION_DOCTYPES = [
	"Quotation",
	"Sales Order",
	"Delivery Note",
	"Sales Invoice",
	"POS Invoice",
	"Supplier Quotation",
	"Purchase Order",
	"Purchase Receipt",
	"Purchase Invoice",
	"Material Request",
	"Stock Entry",
	"Pick List",
	"Subcontracting Order",
	"Subcontracting Receipt",
]

TRANSACTION_ASSETS = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/transaction.js",
	"public/js/operational_uom/scanner.js",
	"public/js/operational_uom/selector.js",
]

doctype_js = {doctype: TRANSACTION_ASSETS for doctype in TRANSACTION_DOCTYPES}
doctype_js["Batch"] = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/batch.js",
]
doctype_js["Stock Reconciliation"] = [
	"public/js/operational_uom/core.js",
	"public/js/operational_uom/scanner.js",
	"public/js/operational_uom/selector.js",
	"public/js/operational_uom/stock_reconciliation.js",
]

page_js = {
	"point-of-sale": [
		"public/js/operational_uom/core.js",
		"public/js/operational_uom/point_of_sale.js",
	],
}

# Each item in the list will be shown as an app in the apps page
# add_to_apps_screen = [
# 	{
# 		"name": "stock_additional",
# 		"logo": "/assets/stock_additional/logo.png",
# 		"title": "Stock Additional",
# 		"route": "/stock_additional",
# 		"has_permission": "stock_additional.api.permission.has_app_permission"
# 	}
# ]

# Includes in <head>
# ------------------

# include js, css files in header of desk.html
# app_include_css = "/assets/stock_additional/css/stock_additional.css"
# app_include_js = "/assets/stock_additional/js/stock_additional.js"

# include js, css files in header of web template
# web_include_css = "/assets/stock_additional/css/stock_additional.css"
# web_include_js = "/assets/stock_additional/js/stock_additional.js"

# include custom scss in every website theme (without file extension ".scss")
# website_theme_scss = "stock_additional/public/scss/website"

# include js, css files in header of web form
# webform_include_js = {"doctype": "public/js/doctype.js"}
# webform_include_css = {"doctype": "public/css/doctype.css"}

# include js in page
# page_js = {"page" : "public/js/file.js"}

# include js in doctype views
# doctype_js = {"doctype" : "public/js/doctype.js"}
# doctype_list_js = {"doctype" : "public/js/doctype_list.js"}
# doctype_tree_js = {"doctype" : "public/js/doctype_tree.js"}
# doctype_calendar_js = {"doctype" : "public/js/doctype_calendar.js"}

# Svg Icons
# ------------------
# include app icons in desk
# app_include_icons = "stock_additional/public/icons.svg"

# Home Pages
# ----------

# application home page (will override Website Settings)
# home_page = "login"

# website user home page (by Role)
# role_home_page = {
# 	"Role": "home_page"
# }

# Generators
# ----------

# automatically create page for each record of this doctype
# website_generators = ["Web Page"]

# automatically load and sync documents of this doctype from downstream apps
# importable_doctypes = [doctype_1]

# Jinja
# ----------

# add methods and filters to jinja environment
# jinja = {
# 	"methods": "stock_additional.utils.jinja_methods",
# 	"filters": "stock_additional.utils.jinja_filters"
# }

# Installation
# ------------

# before_install = "stock_additional.install.before_install"
# after_install = "stock_additional.install.after_install"

# Uninstallation
# ------------

# before_uninstall = "stock_additional.uninstall.before_uninstall"
# after_uninstall = "stock_additional.uninstall.after_uninstall"

# Integration Setup
# ------------------
# To set up dependencies/integrations with other apps
# Name of the app being installed is passed as an argument

# before_app_install = "stock_additional.utils.before_app_install"
# after_app_install = "stock_additional.utils.after_app_install"

# Integration Cleanup
# -------------------
# To clean up dependencies/integrations with other apps
# Name of the app being uninstalled is passed as an argument

# before_app_uninstall = "stock_additional.utils.before_app_uninstall"
# after_app_uninstall = "stock_additional.utils.after_app_uninstall"

# Build
# ------------------
# To hook into the build process

# after_build = "stock_additional.build.after_build"

# Desk Notifications
# ------------------
# See frappe.core.notifications.get_notification_config

# notification_config = "stock_additional.notifications.get_notification_config"

# Permissions
# -----------
# Permissions evaluated in scripted ways

# permission_query_conditions = {
# 	"Event": "frappe.desk.doctype.event.event.get_permission_query_conditions",
# }
#
# has_permission = {
# 	"Event": "frappe.desk.doctype.event.event.has_permission",
# }

# Document Events
# ---------------
# Hook on document methods and events

# doc_events = {
# 	"*": {
# 		"on_update": "method",
# 		"on_cancel": "method",
# 		"on_trash": "method"
# 	}
# }

# Scheduled Tasks
# ---------------

# scheduler_events = {
# 	"all": [
# 		"stock_additional.tasks.all"
# 	],
# 	"daily": [
# 		"stock_additional.tasks.daily"
# 	],
# 	"hourly": [
# 		"stock_additional.tasks.hourly"
# 	],
# 	"weekly": [
# 		"stock_additional.tasks.weekly"
# 	],
# 	"monthly": [
# 		"stock_additional.tasks.monthly"
# 	],
# }

# Testing
# -------

# before_tests = "stock_additional.install.before_tests"

# Extend DocType Class
# ------------------------------
#
# Specify custom mixins to extend the standard doctype controller.
# extend_doctype_class = {
# 	"Task": "stock_additional.custom.task.CustomTaskMixin"
# }

# Overriding Methods
# ------------------------------
#
# override_whitelisted_methods = {
# 	"frappe.desk.doctype.event.event.get_events": "stock_additional.event.get_events"
# }
#
# each overriding function accepts a `data` argument;
# generated from the base implementation of the doctype dashboard,
# along with any modifications made in other Frappe apps
# override_doctype_dashboards = {
# 	"Task": "stock_additional.task.get_dashboard_data"
# }

# exempt linked doctypes from being automatically cancelled
#
# auto_cancel_exempted_doctypes = ["Auto Repeat"]

# Ignore links to specified DocTypes when deleting documents
# -----------------------------------------------------------

# ignore_links_on_delete = ["Communication", "ToDo"]

# Request Events
# ----------------
# before_request = ["stock_additional.utils.before_request"]
# after_request = ["stock_additional.utils.after_request"]

# Job Events
# ----------
# before_job = ["stock_additional.utils.before_job"]
# after_job = ["stock_additional.utils.after_job"]

# User Data Protection
# --------------------

# user_data_fields = [
# 	{
# 		"doctype": "{doctype_1}",
# 		"filter_by": "{filter_by}",
# 		"redact_fields": ["{field_1}", "{field_2}"],
# 		"partial": 1,
# 	},
# 	{
# 		"doctype": "{doctype_2}",
# 		"filter_by": "{filter_by}",
# 		"partial": 1,
# 	},
# 	{
# 		"doctype": "{doctype_3}",
# 		"strict": False,
# 	},
# 	{
# 		"doctype": "{doctype_4}"
# 	}
# ]

# Authentication and authorization
# --------------------------------

# auth_hooks = [
# 	"stock_additional.auth.validate"
# ]

# Automatically update python controller files with type annotations for this app.
# export_python_type_annotations = True

# default_log_clearing_doctypes = {
# 	"Logging DocType Name": 30  # days to retain logs
# }

# Translation
# ------------
# List of apps whose translatable strings should be excluded from this app's translations.
# ignore_translatable_strings_from = []
