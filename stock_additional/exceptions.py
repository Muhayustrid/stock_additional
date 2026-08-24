import frappe


class InvalidCustomUOMError(frappe.ValidationError):
	def __init__(self, item_code: str, uom: str | None, reason: str, warehouse: str | None = None):
		self.item_code = item_code
		self.uom = uom
		self.reason = reason
		self.warehouse = warehouse
		if reason == "duplicate_warehouse":
			message = f"Item {item_code}: Warehouse {warehouse} has duplicate Operational UOM overrides."
		elif reason == "missing_warehouse":
			message = f"Item {item_code}: An Operational UOM override requires a Warehouse."
		elif reason == "missing_uom":
			if warehouse:
				message = f"Item {item_code}: Warehouse {warehouse} UOM {uom} does not exist."
			else:
				message = f"Item {item_code}: Default UOM {uom} does not exist."
		elif warehouse:
			message = (
				f"Item {item_code}: Warehouse {warehouse} UOM {uom} requires a positive "
				"conversion factor in the UOMs table."
			)
		else:
			message = (
				f"Item {item_code}: Default UOM {uom} requires a positive conversion factor "
				"in the UOMs table."
			)
		super().__init__(message)


class OperationalUOMCompatibilityError(frappe.ValidationError):
	def __init__(self, report_name: str, missing_fields: set[str]):
		self.report_name = report_name
		self.missing_fields = set(missing_fields)
		fields = ", ".join(sorted(self.missing_fields))
		super().__init__(f"{report_name} is missing required fields: {fields}.")
