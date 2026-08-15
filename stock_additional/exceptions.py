import frappe


class InvalidCustomUOMError(frappe.ValidationError):
	def __init__(self, item_code: str, uom: str, reason: str):
		self.item_code = item_code
		self.uom = uom
		self.reason = reason
		super().__init__(
			f"Item {item_code}: Default UOM {uom} requires a positive conversion factor in the UOMs table."
		)
