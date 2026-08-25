frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const invocationScans = new WeakMap();
	const rowScans = new WeakMap();
	const scannerAdapterMarker = Symbol.for("stock_additional.operational_uom.scanner_adapter");

	function isWeakKey(value) {
		return value !== null && (typeof value === "object" || typeof value === "function");
	}

	function hasPositiveConversionFactor(value) {
		const factor = Number(value);
		return Number.isFinite(factor) && factor > 0;
	}

	function hasExplicitBarcodeData(data) {
		return Boolean(
			data?.item_code &&
			data?.barcode &&
			hasPositiveConversionFactor(data?.conversion_factor),
		);
	}

	function isAutomaticBatchData(data, frm) {
		return Boolean(
			data?.item_code &&
			data?.batch_no &&
			data?.uom &&
			!data?.barcode &&
			!data?.has_serial_no &&
			!data?.serial_no &&
			frm?.doctype !== "Stock Reconciliation" &&
			frm?.doc?.doctype !== "Stock Reconciliation",
		);
	}

	function physicalQuantity(row) {
		const fieldname = row?.doctype === "Stock Entry Detail" ? "transfer_qty" : "stock_qty";
		const physical = Number(row?.[fieldname]);
		if (Number.isFinite(physical)) return physical;

		const quantity = Number(row?.qty);
		const factor = Number(row?.conversion_factor);
		return Number.isFinite(quantity) && Number.isFinite(factor) ? quantity * factor : null;
	}

	function releaseScan(scan) {
		if (scan.token) state.releasePendingExplicitItemCode?.(scan.token);
	}

	function childRow(frm, scanner) {
		const tableName = scanner?.items_table_name || "items";
		const grid = frm?.fields_dict?.[tableName]?.grid;
		const selected = grid?.get_selected_children?.() || [];
		const candidates = [
			...selected,
			frm?.open_grid_row?.doc,
			frm?.open_grid_row,
			frm?.cur_grid?.grid_row?.doc,
			frm?.cur_grid?.grid_row,
			frm?.cur_grid?.doc,
			grid?.open_grid_row?.doc,
			grid?.open_grid_row,
		].filter(Boolean);

		const rows = grid?.grid_rows || [];
		candidates.push(
			...rows
				.filter((row) => row?.is_open || row?.opened || row?.editing)
				.map((row) => row.doc || row),
		);
		if (!candidates.length && rows.length === 1) {
			candidates.push(rows[0]?.doc || rows[0]);
		}

		return candidates.find(Boolean);
	}

	function contextWarehouse(frm, scanner) {
		const doc = frm?.doc || {};
		if (doc.last_scanned_warehouse) return doc.last_scanned_warehouse;

		const warehouseField = scanner?.get_warehouse_field?.();
		const row = childRow(frm, scanner);
		if (warehouseField && row?.[warehouseField]) return row[warehouseField];

		return doc.set_warehouse;
	}

	function patchScannerPrototype() {
		const prototype = globalThis.erpnext?.utils?.BarcodeScanner?.prototype;
		if (!prototype || prototype[scannerAdapterMarker]) return;

		const originalScanApiCall = prototype.scan_api_call;
		const originalUpdateTable = prototype.update_table;
		const originalSetBarcodeUOM = prototype.set_barcode_uom;

		if (originalScanApiCall) {
			prototype.scan_api_call = function (input, callback) {
				const originalCall = globalThis.frappe?.call;
				if (typeof originalCall !== "function") {
					return originalScanApiCall.apply(this, arguments);
				}

				const frm = this.frm;
				const scanner = this;
				globalThis.frappe.call = function (options, ...rest) {
					const ctx = options?.args?.ctx;
					if (ctx && typeof ctx === "object" && !Array.isArray(ctx)) {
						options = {
							...options,
							args: {
								...options.args,
								ctx: {
									...ctx,
									operational_warehouse: contextWarehouse(frm, scanner),
									operational_doctype: frm?.doctype || frm?.doc?.doctype,
								},
							},
						};
					}
					return originalCall.call(this, options, ...rest);
				};

				try {
					return originalScanApiCall.apply(this, arguments);
				} finally {
					globalThis.frappe.call = originalCall;
				}
			};
		}

		if (originalUpdateTable) {
			prototype.update_table = function (data) {
				const scan = {
					data: data || {},
					physicalQuantity: null,
					token: hasExplicitBarcodeData(data)
						? state.reservePendingExplicitItemCode?.(data.item_code)
						: undefined,
				};
				const receiver = new Proxy(this, {});
				invocationScans.set(receiver, scan);
				const cleanup = () => {
					invocationScans.delete(receiver);
					releaseScan(scan);
				};
				const factor = Number(data?.conversion_factor);
				const isStockReconciliation =
					this.frm?.doctype === "Stock Reconciliation" ||
					this.frm?.doc?.doctype === "Stock Reconciliation";
				if (
					data?.item_code &&
					data?.batch_no &&
					data?.uom &&
					!data?.barcode &&
					!data?.has_serial_no &&
					!data?.serial_no &&
					!isStockReconciliation &&
					hasPositiveConversionFactor(factor) &&
					typeof state.physicalQuantityIsRepresentable === "function" &&
					!state.physicalQuantityIsRepresentable(1, factor)
				) {
					cleanup();
					return Promise.reject(
						new Error(
							"Physical quantity cannot be represented at the configured quantity precision.",
						),
					);
				}

				let result;
				try {
					result = originalUpdateTable.apply(receiver, arguments);
				} catch (error) {
					cleanup();
					throw error;
				}

				if (result && typeof result.finally === "function") {
					return result
						.then(async (row) => {
							const quantity = Number(row?.qty);
							const automaticPhysicalQuantity = Number(scan.physicalQuantity);
							if (typeof globalThis.frappe?.after_server_call === "function") {
								await globalThis.frappe.after_server_call();
							}

							if (
								!row ||
								!Number.isFinite(quantity) ||
								this.frm?.doctype === "Stock Reconciliation" ||
								this.frm?.doc?.doctype === "Stock Reconciliation"
							) {
								return row;
							}

							const factor = Number(data?.conversion_factor);
							const ownsUOM = scan.token
								? state.explicitRows.has(row.name)
								: state.automaticRows.has(row.name);
							if (data?.batch_no && ownsUOM) row.batch_no = data.batch_no;
							if (
								data?.uom &&
								Number.isFinite(factor) &&
								factor > 0 &&
								ownsUOM
							) {
								row.uom = data.uom;
								row.conversion_factor = factor;
								const physicalField = row.doctype === "Stock Entry Detail" ? "transfer_qty" : "stock_qty";
								if (frappe.meta?.has_field?.(row.doctype, physicalField)) {
									const physical = Number.isFinite(automaticPhysicalQuantity) && automaticPhysicalQuantity > 0
										? automaticPhysicalQuantity
										: quantity * factor;
									row.qty = physical / factor;
									row[physicalField] = physical;
								}
							}
							return row;
						})
						.finally(cleanup);
				}
				cleanup();
				return result;
			};
		}

		const originalSetBarcode = prototype.set_barcode;
		if (originalSetBarcode) {
			prototype.set_barcode = function (row, barcode) {
				const pending = invocationScans.get(this);
				if (isWeakKey(row)) rowScans.delete(row);
				if (pending?.token) state.bindPendingExplicitItemCode?.(row, pending.token);
				return originalSetBarcode.apply(this, arguments);
			};
		}

		const originalSetBatchNo = prototype.set_batch_no;
		if (originalSetBatchNo) {
			prototype.set_batch_no = function (row, batchNo) {
				const invocation = invocationScans.get(this);
				if (batchNo && isWeakKey(row)) rowScans.set(row, { batch_no: batchNo });
				if (isAutomaticBatchData(invocation?.data, this.frm)) {
					invocation.physicalQuantity = physicalQuantity(row);
				}
				return originalSetBatchNo.apply(this, arguments);
			};
		}

		if (originalSetBarcodeUOM) {
			prototype.set_barcode_uom = function (row, uom) {
				const invocation = invocationScans.get(this);
				const data = invocation?.data || rowScans.get(row);
				if (uom && invocation?.token) {
					state.markExplicit(row);
				} else if (uom && data?.batch_no) {
					state.markAutomatic(row);
				}
				const applying = Boolean(row?.name && uom && data);
				if (applying) state.applyingRows.set(row.name, true);
				const cleanup = () => {
					if (applying) state.applyingRows.delete(row.name);
					rowScans.delete(row);
				};

				let result;
				try {
					result = originalSetBarcodeUOM.apply(this, arguments);
				} catch (error) {
					cleanup();
					throw error;
				}

				if (result && typeof result.finally === "function") {
					return result.finally(cleanup);
				}
				cleanup();
				return result;
			};
		}

		Object.defineProperty(prototype, scannerAdapterMarker, { value: true });
	}

	state.contextWarehouse = contextWarehouse;
	state.install_scanner_adapter = (frm) => {
		patchScannerPrototype();
		return frm?.barcode_scanner;
	};

	patchScannerPrototype();
})();
