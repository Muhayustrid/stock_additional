frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const SOURCE_FIELDS = [
		"prevdoc_docname",
		"quotation_item",
		"supplier_quotation_item",
		"material_request_item",
		"sales_order_item",
		"so_detail",
		"si_detail",
		"dn_detail",
		"purchase_order_item",
		"purchase_receipt_item",
		"purchase_invoice_item",
		"po_detail",
		"pr_detail",
		"scio_detail",
		"ste_detail",
		"sco_rm_detail",
		"reference_name",
		"subcontracting_order_item",
		"request_for_quotation_item",
		"delivery_note_item",
	];
	const installedForms = new WeakSet();
	// Rows whose wrapped item_code handler is still awaiting its original core
	// handler. Core controllers apply server details (including the stock UOM)
	// through frappe.model.set_value during that window, which re-triggers the
	// wrapped uom handler; that programmatic commit is not a manual user edit.
	const serverDetailRows = new Set();

	state.automaticRows ??= new Map();
	state.explicitRows ??= new Map();
	state.applyingRows ??= new Map();
	state.requestVersions ??= new Map();

	function finite(value) {
		if (value === null || value === undefined || value === "") return null;
		const number = Number(value);
		return Number.isFinite(number) ? number : null;
	}

	function stockEntryRow(row, frm) {
		return row?.doctype === "Stock Entry Detail" || frm?.doc?.doctype === "Stock Entry";
	}

	function physicalField(row, frm) {
		return stockEntryRow(row, frm) ? "transfer_qty" : "stock_qty";
	}

	function supportsOperationalFields(row, frm) {
		if (!row?.doctype || typeof frappe.meta?.has_field !== "function") return false;
		return ["qty", "uom", "conversion_factor", physicalField(row, frm)].every((fieldname) =>
			Boolean(frappe.meta.has_field(row.doctype, fieldname)),
		);
	}

	function shouldApply(row) {
		return Boolean(
			row?.__islocal &&
			row.item_code &&
			!row.has_serial_no &&
			!SOURCE_FIELDS.some((field) => row[field]),
		);
	}

	function rowWarehouse(first, second) {
		let row = first;
		let frm = second;
		if (first?.doc?.doctype && second && !second.doc) {
			frm = first;
			row = second;
		}

		if (stockEntryRow(row, frm)) return row?.s_warehouse || row?.t_warehouse;
		return row?.warehouse || frm?.doc?.set_warehouse;
	}

	function rowFromArgs(frm, args) {
		const cdt = args?.[1];
		const cdn = args?.[2];
		if (cdn && typeof frappe.get_doc === "function") {
			const row = frappe.get_doc(cdt, cdn);
			if (row) return row;
		}

		const values = Object.values(frm?.doc || {});
		for (const value of values) {
			if (!Array.isArray(value)) continue;
			const row = value.find((candidate) => candidate?.name === cdn);
			if (row) return row;
		}

		return args?.[0]?.name === cdn ? args[0] : undefined;
	}

	function currentStockQty(row, frm, preserved) {
		const explicit = finite(preserved);
		if (explicit !== null) return explicit;

		const physical = finite(row?.[physicalField(row, frm)]);
		if (physical !== null) return physical;

		const qty = finite(row?.qty) ?? 0;
		const factor = finite(row?.conversion_factor);
		return qty * (factor !== null && factor > 0 ? factor : 1);
	}

	function requestSnapshot(frm, row) {
		const snapshot = {
			item_code: row.item_code,
			warehouse: rowWarehouse(row, frm),
			version: 0,
		};
		if (row.name) {
			snapshot.version = (state.requestVersions.get(row.name) || 0) + 1;
			state.requestVersions.set(row.name, snapshot.version);
		}
		return snapshot;
	}

	function requestIsCurrent(frm, row, snapshot) {
		return (
			(!row.name || state.requestVersions.get(row.name) === snapshot.version) &&
			row.item_code === snapshot.item_code &&
			rowWarehouse(row, frm) === snapshot.warehouse
		);
	}

	function resolutionResult(result) {
		return result?.uom ? result : result?.message || result;
	}

	async function resolve(frm, row) {
		const snapshot = requestSnapshot(frm, row);
		const result = await frappe.xcall("stock_additional.api.get_operational_uom", {
			item_code: snapshot.item_code,
			warehouse: snapshot.warehouse,
		}, "GET");
		return { ...snapshot, resolved: resolutionResult(result) };
	}

	async function setOperationalValues(frm, row, resolved, preserved) {
		const factor = finite(resolved?.conversion_factor);
		if (!resolved?.uom || factor === null || factor <= 0) {
			throw new Error("Operational UOM resolution is invalid.");
		}

		const physicalQty = currentStockQty(row, frm, preserved);
		if (physicalQty !== 0 && !physicalQuantityIsRepresentable(physicalQty, factor)) {
			throw new Error(
				"Physical quantity cannot be represented at the configured quantity precision.",
			);
		}
		const fieldname = physicalField(row, frm);
		const values = {
			uom: resolved.uom,
			conversion_factor: factor,
			qty: physicalQty / factor,
		};
		if (row.name) state.applyingRows.set(row.name, true);
		try {
			await frappe.model.set_value(row.doctype, row.name, values);
			if (finite(row[fieldname]) !== physicalQty) {
				row.qty = values.qty;
				await frappe.model.set_value(row.doctype, row.name, { [fieldname]: physicalQty });
				row.qty = values.qty;
			}
		} finally {
			if (row.name) state.applyingRows.delete(row.name);
		}
		if (row.name && !state.explicitRows.has(row.name)) state.markAutomatic(row);
	}

	async function applyDefault(frm, row, preserved) {
		if (!shouldApply(row) || state.explicitRows.has(row?.name)) return;
		const request = await resolve(frm, row);
		if (
			!requestIsCurrent(frm, row, request) ||
			!shouldApply(row) ||
			state.explicitRows.has(row?.name)
		) {
			return;
		}
		return setOperationalValues(frm, row, request.resolved, preserved);
	}

	async function handleWarehouseChange(frm, row, preserved) {
		if (!row?.name || !state.automaticRows.has(row.name) || !row.item_code) return;
		const physicalQty = currentStockQty(row, frm, preserved);
		const request = await resolve(frm, row);
		if (
			!requestIsCurrent(frm, row, request) ||
			!state.automaticRows.has(row.name) ||
			!shouldApply(row)
		) {
			return;
		}
		return setOperationalValues(frm, row, request.resolved, physicalQty);
	}

	function precision() {
		const value = Number(frappe.get_precision?.("Stock Entry Detail", "qty"));
		if (Number.isFinite(value)) return value;
		return Number(frappe.boot?.sysdefaults?.float_precision) || 3;
	}

	function physicalQuantityIsRepresentable(physicalQty, factor) {
		const digits = precision();
		const operationalQty = physicalQty / factor;
		const roundedQty = Number(operationalQty.toFixed(digits));
		const reconstructed = roundedQty * factor;
		const tolerance = Number.EPSILON * Math.max(1, Math.abs(physicalQty), Math.abs(reconstructed)) * 8;
		return Math.abs(reconstructed - physicalQty) <= tolerance;
	}

	function formatNumber(value, alwaysShowDecimals) {
		const digits = precision();
		if (typeof frappe.format === "function") {
			return String(
				frappe.format(
					value,
					{ fieldtype: "Float", precision: digits },
					{ inline: 1, always_show_decimals: alwaysShowDecimals },
				),
			);
		}
		return Number(value).toLocaleString("en-US", {
			minimumFractionDigits: alwaysShowDecimals ? digits : 0,
			maximumFractionDigits: digits,
		});
	}

	function trimZeros(value) {
		return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
	}

	function label(value) {
		return typeof frappe.utils?.escape_html === "function"
			? frappe.utils.escape_html(String(value))
			: String(value);
	}

	function formatOperationalQty(stockQty, resolved) {
		const stock = finite(stockQty);
		const factor = finite(resolved?.conversion_factor);
		if (stock === null || !resolved?.uom || !resolved?.stock_uom || factor === null || factor <= 0) {
			throw new Error("Operational quantity resolution is invalid.");
		}

		const stockDisplay = trimZeros(formatNumber(stock, false));
		const uom = label(resolved.uom);
		const stockUOM = label(resolved.stock_uom);
		if (stock === 0 || resolved.uom === resolved.stock_uom || !resolved.must_be_whole_number) {
			const operationalDisplay =
				stock === 0 || resolved.uom === resolved.stock_uom
					? stockDisplay
					: formatNumber(stock / factor, true);
			return `${operationalDisplay} ${uom} (${stockDisplay} ${stockUOM})`;
		}

		if (stock > 0) {
			const fullUnits = Math.floor(stock / factor);
			const loose = stock - fullUnits * factor;
			const fullDisplay = trimZeros(formatNumber(fullUnits, false));
			if (loose > 0) {
				const looseDisplay = trimZeros(formatNumber(loose, false));
				return `${fullDisplay} ${uom} + ${looseDisplay} ${stockUOM} (${stockDisplay} ${stockUOM})`;
			}
			return `${fullDisplay} ${uom} (${stockDisplay} ${stockUOM})`;
		}

		return `${formatNumber(stock / factor, true)} ${uom} (${stockDisplay} ${stockUOM})`;
	}

	function afterServerCall() {
		return typeof frappe.after_server_call === "function" ? frappe.after_server_call() : undefined;
	}

	async function awaitServerQuiescence() {
		// Core Stock Entry controllers apply server details through fire-and-forget
		// frappe.model.set_value chains that register their own server round-trips
		// (uom details, incoming rate) a few microtasks after the item_code
		// response settles. Wait for the request counter to stay at zero across a
		// macrotask so the row holds its final server values before it is read.
		for (let attempt = 0; attempt < 20; attempt++) {
			if (frappe.request?.ajax_count) {
				await afterServerCall();
				continue;
			}
			await new Promise((resolve) => setTimeout(resolve, 0));
			if (!frappe.request?.ajax_count) return;
		}
	}

	function installTransactionAdapter(frm) {
		if (!frm || installedForms.has(frm)) return frm;
		installedForms.add(frm);
		frm.cscript ??= {};

		for (const field of ["item_code", "warehouse", "s_warehouse", "t_warehouse", "uom"]) {
			const original = frm.cscript[field];
			frm.cscript[field] = function (...args) {
				const beforeRow = rowFromArgs(frm, args);
				const preserved =
					field === "warehouse" || field === "s_warehouse" || field === "t_warehouse"
						? currentStockQty(beforeRow, frm)
						: undefined;
			return (async () => {
				const result = original?.apply(this, args);
				// Core item_code handlers apply server details (including the stock
				// UOM) through fire-and-forget frappe.model.set_value calls whose
				// script triggers — including the core uom handler's own server
				// round-trip — settle only after the original resolves. Hold the
				// guard until this handler's own operational application has
				// finished, so those programmatic commits never mark the row
				// explicit; a genuine later user edit still does.
				const guardRow = field === "item_code" ? beforeRow?.name : undefined;
				if (guardRow) serverDetailRows.add(guardRow);
				try {
					await result;
					await afterServerCall();
					const row = rowFromArgs(frm, args) || beforeRow;
					if (!row) return result;
					if (!supportsOperationalFields(row, frm)) return result;

					if (field === "item_code") {
						if (!shouldApply(row)) return result;
						if (state.consumePendingExplicitItemCode?.(row)) {
							state.markExplicit(row);
							return result;
						}
						if (!state.explicitRows.has(row.name)) {
							await awaitServerQuiescence();
							await applyDefault(frm, row);
						}
					} else if (
						field === "warehouse" ||
						field === "s_warehouse" ||
						field === "t_warehouse"
					) {
						await handleWarehouseChange(frm, row, preserved);
					} else if (!state.applyingRows.has(row.name)) {
						if (row.name && serverDetailRows.has(row.name)) return result;
						state.automaticRows.delete(row.name);
						if (row.uom) state.markExplicit(row);
					}
					return result;
				} finally {
					if (guardRow) serverDetailRows.delete(guardRow);
				}
			})();
			};
		}

		return frm;
	}

	Object.assign(state, {
		SOURCE_FIELDS,
		shouldApply,
		rowWarehouse,
		physicalQuantityIsRepresentable,
		applyDefault,
		handleWarehouseChange,
		markExplicit: state.markExplicit,
		formatOperationalQty,
		install_transaction_adapter: installTransactionAdapter,
	});

	if (globalThis.cur_frm) installTransactionAdapter(globalThis.cur_frm);
})();
