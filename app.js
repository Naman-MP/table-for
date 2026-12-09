(function (root) {
  "use strict";

  var MAX_MONEY_CENTS = 100000000;
  var MAX_TAX_PERCENT = 100;
  var MAX_TIP_PERCENT = 500;
  var MIN_DINERS = 1;
  var MAX_DINERS = 20;
  var MIN_QTY = 1;
  var MAX_QTY = 99;
  var MAX_SAVED_SPLITS = 50;
  var STORAGE_KEY = "tableLedger.savedSplits.v1";
  var TIP_PRESET_VALUES = ["0", "15", "18", "20", "25"];

  var CURRENCY_CONFIG = {
    USD: { symbol: "$", code: "USD" },
    EUR: { symbol: "\u20AC", code: "EUR" },
    GBP: { symbol: "\u00A3", code: "GBP" }
  };

  function getCurrencyConfig(currencyCode) {
    if (currencyCode && Object.prototype.hasOwnProperty.call(CURRENCY_CONFIG, currencyCode)) {
      return CURRENCY_CONFIG[currencyCode];
    }
    return CURRENCY_CONFIG.USD;
  }

  function cloneState(state) {
    return {
      title: typeof state.title === "string" ? state.title : "",
      currency: getCurrencyConfig(state.currency).code,
      mode: state.mode === "itemized" ? "itemized" : "equal",
      subtotalInput: typeof state.subtotalInput === "string" ? state.subtotalInput : "",
      taxMode: state.taxMode === "fixed" ? "fixed" : "percent",
      taxInput: typeof state.taxInput === "string" ? state.taxInput : "",
      tipPreset: typeof state.tipPreset === "string" ? state.tipPreset : "custom",
      tipInput: typeof state.tipInput === "string" ? state.tipInput : "",
      tipBasis: state.tipBasis === "post" ? "post" : "pre",
      dinerCountInput: typeof state.dinerCountInput === "string" ? state.dinerCountInput : String((state.diners && state.diners.length) || 2),
      diners: Array.isArray(state.diners)
        ? state.diners.map(function (diner, idx) {
            return {
              id: diner && typeof diner.id === "string" && diner.id ? diner.id : "d" + (idx + 1),
              name: diner && typeof diner.name === "string" ? diner.name : ""
            };
          })
        : [],
      items: Array.isArray(state.items)
        ? state.items.map(function (item, idx) {
            return {
              id: item && typeof item.id === "string" && item.id ? item.id : "item-" + (idx + 1),
              name: item && typeof item.name === "string" ? item.name : "",
              priceInput: item && typeof item.priceInput === "string" ? item.priceInput : "",
              qtyInput: item && typeof item.qtyInput === "string" ? item.qtyInput : "1",
              assignedDinerIds: Array.isArray(item && item.assignedDinerIds)
                ? item.assignedDinerIds.filter(function (id) { return typeof id === "string"; })
                : []
            };
          })
        : [],
      rounding: state.rounding === "nearest_50" || state.rounding === "up_100" ? state.rounding : "exact"
    };
  }

  function parseMoneyInput(raw) {
    if (raw === undefined || raw === null) {
      return { valid: true, cents: 0, empty: true, error: null };
    }
    if (typeof raw !== "string" && typeof raw !== "number") {
      return { valid: false, cents: null, empty: false, error: "Enter a valid amount." };
    }
    var trimmed = String(raw).trim();
    if (trimmed === "") {
      return { valid: true, cents: 0, empty: true, error: null };
    }
    if (trimmed.charAt(0) === "-") {
      return { valid: false, cents: null, empty: false, error: "Amount cannot be negative." };
    }
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
      return { valid: false, cents: null, empty: false, error: "Enter a valid non-negative number." };
    }
    var parts = trimmed.split(".");
    var wholeStr = parts[0] || "0";
    var fracStr = parts.length > 1 ? parts[1] : "";
    if (fracStr.length > 2) {
      return { valid: false, cents: null, empty: false, error: "Use at most 2 decimal places." };
    }
    var whole = parseInt(wholeStr, 10);
    var paddedFrac = (fracStr + "00").slice(0, 2);
    var frac = parseInt(paddedFrac, 10);
    if (!Number.isFinite(whole) || !Number.isFinite(frac)) {
      return { valid: false, cents: null, empty: false, error: "Enter a valid amount." };
    }
    var cents = whole * 100 + frac;
    if (!Number.isSafeInteger(cents) || cents > MAX_MONEY_CENTS) {
      return { valid: false, cents: null, empty: false, error: "Amount cannot exceed 1,000,000.00." };
    }
    return { valid: true, cents: cents, empty: false, error: null };
  }

  function parsePercentInput(raw, maxPercent) {
    var limit = typeof maxPercent === "number" && Number.isFinite(maxPercent) ? maxPercent : 100;
    if (raw === undefined || raw === null) {
      return { valid: true, value: 0, empty: true, error: null };
    }
    if (typeof raw !== "string" && typeof raw !== "number") {
      return { valid: false, value: null, empty: false, error: "Enter a valid percentage." };
    }
    var trimmed = String(raw).trim();
    if (trimmed === "") {
      return { valid: true, value: 0, empty: true, error: null };
    }
    if (trimmed.charAt(0) === "-") {
      return { valid: false, value: null, empty: false, error: "Percentage cannot be negative." };
    }
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
      return { valid: false, value: null, empty: false, error: "Enter a valid percentage." };
    }
    var value = Number(trimmed);
    if (!Number.isFinite(value)) {
      return { valid: false, value: null, empty: false, error: "Enter a valid percentage." };
    }
    if (value > limit) {
      return { valid: false, value: null, empty: false, error: "Percentage cannot exceed " + limit + "%." };
    }
    return { valid: true, value: value, empty: false, error: null };
  }

  function parseIntRange(raw, min, max, label) {
    var name = label || "Value";
    if (raw === undefined || raw === null) {
      return { valid: false, value: null, error: name + " must be between " + min + " and " + max + "." };
    }
    if (typeof raw !== "string" && typeof raw !== "number") {
      return { valid: false, value: null, error: name + " must be a whole number." };
    }
    var trimmed = String(raw).trim();
    if (trimmed === "" || !/^\d+$/.test(trimmed)) {
      return { valid: false, value: null, error: name + " must be a whole number between " + min + " and " + max + "." };
    }
    var parsed = parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
      return { valid: false, value: null, error: name + " must be between " + min + " and " + max + "." };
    }
    return { valid: true, value: parsed, error: null };
  }

  function formatCents(cents, currencyCode) {
    var cfg = getCurrencyConfig(currencyCode);
    var safeCents = typeof cents === "number" && Number.isFinite(cents) ? Math.round(cents) : 0;
    var negative = safeCents < 0;
    var absCents = Math.abs(safeCents);
    var whole = Math.floor(absCents / 100);
    var frac = absCents % 100;
    var wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    var fracFormatted = frac < 10 ? "0" + frac : String(frac);
    return (negative ? "-" : "") + cfg.symbol + wholeFormatted + "." + fracFormatted;
  }

  function allocateByWeights(totalCents, weights) {
    if (!Array.isArray(weights) || weights.length === 0) {
      return [];
    }
    var total = typeof totalCents === "number" && Number.isFinite(totalCents) ? Math.round(totalCents) : 0;
    if (total === 0) {
      return weights.map(function () { return 0; });
    }
    if (total < 0) {
      var positiveAllocated = allocateByWeights(-total, weights);
      return positiveAllocated.map(function (v) { return v === 0 ? 0 : -v; });
    }

    var cleanWeights = weights.map(function (w) {
      return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 0;
    });
    var weightSum = 0;
    var i;
    for (i = 0; i < cleanWeights.length; i += 1) {
      weightSum += cleanWeights[i];
    }
    if (weightSum <= 0) {
      cleanWeights = weights.map(function () { return 1; });
      weightSum = cleanWeights.length;
    }

    var allInts = Number.isInteger(total) && cleanWeights.every(function (w) { return Number.isInteger(w); });
    var allocations = new Array(cleanWeights.length);
    var remainders = new Array(cleanWeights.length);
    var allocatedSum = 0;

    if (allInts && typeof BigInt === "function") {
      var bigTotal = BigInt(total);
      var bigSum = BigInt(weightSum);
      for (i = 0; i < cleanWeights.length; i += 1) {
        var numerator = bigTotal * BigInt(cleanWeights[i]);
        var floorVal = Number(numerator / bigSum);
        var remVal = numerator % bigSum;
        allocations[i] = floorVal;
        remainders[i] = { index: i, rem: remVal, isBig: true };
        allocatedSum += floorVal;
      }
      remainders.sort(function (a, b) {
        if (b.rem > a.rem) return 1;
        if (b.rem < a.rem) return -1;
        return a.index - b.index;
      });
    } else {
      for (i = 0; i < cleanWeights.length; i += 1) {
        var exact = (total * cleanWeights[i]) / weightSum;
        var floored = Math.floor(exact);
        allocations[i] = floored;
        remainders[i] = { index: i, rem: exact - floored, isBig: false };
        allocatedSum += floored;
      }
      remainders.sort(function (a, b) {
        if (Math.abs(b.rem - a.rem) > 1e-12) {
          return b.rem - a.rem;
        }
        return a.index - b.index;
      });
    }

    var leftover = total - allocatedSum;
    var idx = 0;
    while (leftover > 0 && remainders.length > 0) {
      allocations[remainders[idx].index] += 1;
      leftover -= 1;
      idx = (idx + 1) % remainders.length;
    }
    while (leftover < 0 && remainders.length > 0) {
      var revIdx = remainders.length - 1 - idx;
      if (allocations[remainders[revIdx].index] > 0) {
        allocations[remainders[revIdx].index] -= 1;
        leftover += 1;
      }
      idx = (idx + 1) % remainders.length;
    }

    return allocations;
  }

  function resolveDinerDisplayName(diner, index) {
    var trimmed = diner && typeof diner.name === "string" ? diner.name.trim() : "";
    return trimmed || "Diner " + (index + 1);
  }

  function resolveItemDisplayName(item, index) {
    var trimmed = item && typeof item.name === "string" ? item.name.trim() : "";
    return trimmed || "Item " + (index + 1);
  }

  function resolveBillTitle(state) {
    var trimmed = state && typeof state.title === "string" ? state.title.trim() : "";
    return trimmed || "Untitled Split";
  }

  function applyRounding(exactTotalCents, roundingMode) {
    if (exactTotalCents === 0) {
      return 0;
    }
    if (roundingMode === "nearest_50") {
      return Math.round(exactTotalCents / 50) * 50;
    }
    if (roundingMode === "up_100") {
      return Math.ceil(exactTotalCents / 100) * 100;
    }
    return exactTotalCents;
  }

  function calculateSplit(rawState) {
    var state = rawState || {};
    var mode = state.mode === "itemized" ? "itemized" : "equal";
    var taxMode = state.taxMode === "fixed" ? "fixed" : "percent";
    var tipBasis = state.tipBasis === "post" ? "post" : "pre";
    var rounding = state.rounding === "nearest_50" || state.rounding === "up_100" ? state.rounding : "exact";
    var dinersList = Array.isArray(state.diners) ? state.diners : [];
    var itemsList = Array.isArray(state.items) ? state.items : [];

    var errors = {
      subtotal: null,
      tax: null,
      tip: null,
      dinerCount: null,
      items: {},
      itemFields: {},
      summaryMessages: []
    };
    var valid = true;

    // Validate diner count
    var rawDinerCount = state.dinerCountInput !== undefined ? state.dinerCountInput : String(dinersList.length);
    var dinerCountParsed = parseIntRange(rawDinerCount, MIN_DINERS, MAX_DINERS, "Diner count");
    if (!dinerCountParsed.valid) {
      errors.dinerCount = dinerCountParsed.error;
      errors.summaryMessages.push(dinerCountParsed.error);
      valid = false;
    } else if (dinersList.length < MIN_DINERS || dinersList.length > MAX_DINERS) {
      errors.dinerCount = "Diner count must be between " + MIN_DINERS + " and " + MAX_DINERS + ".";
      errors.summaryMessages.push(errors.dinerCount);
      valid = false;
    }

    var dinerIndexMap = {};
    var i;
    for (i = 0; i < dinersList.length; i += 1) {
      if (dinersList[i] && typeof dinersList[i].id === "string") {
        dinerIndexMap[dinersList[i].id] = i;
      }
    }

    var dinerSubtotals = dinersList.map(function () { return 0; });
    var subtotalCents = 0;
    var itemLineTotals = {};

    if (mode === "equal") {
      var subtotalParsed = parseMoneyInput(state.subtotalInput);
      if (!subtotalParsed.valid) {
        errors.subtotal = subtotalParsed.error;
        errors.summaryMessages.push("Subtotal: " + subtotalParsed.error);
        valid = false;
      } else {
        subtotalCents = subtotalParsed.cents;
        dinerSubtotals = allocateByWeights(subtotalCents, dinersList.map(function () { return 1; }));
      }
    } else {
      for (i = 0; i < itemsList.length; i += 1) {
        var item = itemsList[i] || {};
        var itemId = typeof item.id === "string" && item.id ? item.id : "item-" + (i + 1);
        var itemDisplay = resolveItemDisplayName(item, i);
        var priceParsed = parseMoneyInput(item.priceInput);
        var qtyParsed = parseIntRange(item.qtyInput, MIN_QTY, MAX_QTY, "Quantity");

        var itemFieldErr = {
          price: priceParsed.valid ? null : priceParsed.error,
          qty: qtyParsed.valid ? null : qtyParsed.error,
          assign: null
        };
        errors.itemFields[itemId] = itemFieldErr;

        if (!priceParsed.valid || !qtyParsed.valid) {
          var rowErr = !priceParsed.valid ? priceParsed.error : qtyParsed.error;
          errors.items[itemId] = rowErr;
          errors.summaryMessages.push(itemDisplay + ": " + rowErr);
          itemLineTotals[itemId] = 0;
          valid = false;
          continue;
        }

        var lineCents = priceParsed.cents * qtyParsed.value;
        if (lineCents > MAX_MONEY_CENTS) {
          var lineCapErr = "Line total cannot exceed 1,000,000.00.";
          itemFieldErr.price = lineCapErr;
          errors.items[itemId] = lineCapErr;
          errors.summaryMessages.push(itemDisplay + ": " + lineCapErr);
          itemLineTotals[itemId] = 0;
          valid = false;
          continue;
        }

        itemLineTotals[itemId] = lineCents;
        subtotalCents += lineCents;

        var rawAssigned = Array.isArray(item.assignedDinerIds) ? item.assignedDinerIds : [];
        var seenIndices = {};
        var activeIndices = [];
        for (var j = 0; j < rawAssigned.length; j += 1) {
          var dId = rawAssigned[j];
          if (Object.prototype.hasOwnProperty.call(dinerIndexMap, dId)) {
            var dIdx = dinerIndexMap[dId];
            if (!seenIndices[dIdx]) {
              seenIndices[dIdx] = true;
              activeIndices.push(dIdx);
            }
          }
        }
        activeIndices.sort(function (a, b) { return a - b; });

        if (lineCents > 0 && activeIndices.length === 0) {
          var assignErr = "Assign at least one diner to " + itemDisplay + ".";
          itemFieldErr.assign = assignErr;
          errors.items[itemId] = assignErr;
          errors.summaryMessages.push(assignErr);
          valid = false;
        } else if (lineCents > 0 && activeIndices.length > 0) {
          var itemShares = allocateByWeights(lineCents, activeIndices.map(function () { return 1; }));
          for (var k = 0; k < activeIndices.length; k += 1) {
            dinerSubtotals[activeIndices[k]] += itemShares[k];
          }
        }
      }

      if (subtotalCents > MAX_MONEY_CENTS) {
        errors.summaryMessages.push("Items subtotal cannot exceed 1,000,000.00.");
        valid = false;
      }
    }

    // Validate & compute tax
    var taxCents = 0;
    if (taxMode === "percent") {
      var taxPctParsed = parsePercentInput(state.taxInput, MAX_TAX_PERCENT);
      if (!taxPctParsed.valid) {
        errors.tax = taxPctParsed.error;
        errors.summaryMessages.push("Tax: " + taxPctParsed.error);
        valid = false;
      } else {
        taxCents = Math.round((subtotalCents * taxPctParsed.value) / 100);
      }
    } else {
      var taxMoneyParsed = parseMoneyInput(state.taxInput);
      if (!taxMoneyParsed.valid) {
        errors.tax = taxMoneyParsed.error;
        errors.summaryMessages.push("Tax: " + taxMoneyParsed.error);
        valid = false;
      } else {
        taxCents = taxMoneyParsed.cents;
      }
    }

    // Validate & compute tip
    var tipCents = 0;
    var tipParsed = parsePercentInput(state.tipInput, MAX_TIP_PERCENT);
    if (!tipParsed.valid) {
      errors.tip = tipParsed.error;
      errors.summaryMessages.push("Tip: " + tipParsed.error);
      valid = false;
    } else {
      var tipBase = tipBasis === "post" ? subtotalCents + taxCents : subtotalCents;
      tipCents = Math.round((tipBase * tipParsed.value) / 100);
    }

    var effectiveTipPercent = subtotalCents === 0 ? 0 : Math.round((tipCents / subtotalCents) * 10000) / 100;
    var grandTotalCents = subtotalCents + taxCents + tipCents;

    var dinerTaxes = allocateByWeights(taxCents, dinerSubtotals);
    var dinerTips = allocateByWeights(tipCents, dinerSubtotals);

    var dinerResults = [];
    var collectedTotalCents = 0;

    for (i = 0; i < dinersList.length; i += 1) {
      var dinerObj = dinersList[i] || {};
      var dSub = dinerSubtotals[i] || 0;
      var dTax = dinerTaxes[i] || 0;
      var dTip = dinerTips[i] || 0;
      var exactTotal = dSub + dTax + dTip;
      var roundedTotal = applyRounding(exactTotal, rounding);
      collectedTotalCents += roundedTotal;

      dinerResults.push({
        id: typeof dinerObj.id === "string" && dinerObj.id ? dinerObj.id : "d" + (i + 1),
        name: resolveDinerDisplayName(dinerObj, i),
        subtotalCents: dSub,
        taxCents: dTax,
        tipCents: dTip,
        exactTotalCents: exactTotal,
        roundedTotalCents: roundedTotal
      });
    }

    var roundingDeltaCents = collectedTotalCents - grandTotalCents;
    var perPersonAverageCents = dinersList.length === 0 ? 0 : Math.round(grandTotalCents / dinersList.length);

    return {
      valid: valid,
      errors: errors,
      itemLineTotals: itemLineTotals,
      subtotalCents: subtotalCents,
      taxCents: taxCents,
      tipCents: tipCents,
      effectiveTipPercent: effectiveTipPercent,
      grandTotalCents: grandTotalCents,
      collectedTotalCents: collectedTotalCents,
      roundingDeltaCents: roundingDeltaCents,
      perPersonAverageCents: perPersonAverageCents,
      diners: dinerResults
    };
  }

  function formatPlainTextSummary(state, result) {
    var safeState = state || {};
    var safeResult = result || calculateSplit(safeState);
    var currency = getCurrencyConfig(safeState.currency).code;
    var title = resolveBillTitle(safeState);
    var modeLabel = safeState.mode === "itemized" ? "Itemized Split" : "Equal Split";
    var lines = [
      title + " (" + modeLabel + ")",
      "----------------------------------------",
      "Subtotal: " + formatCents(safeResult.subtotalCents, currency),
      "Tax: " + formatCents(safeResult.taxCents, currency),
      "Tip: " + formatCents(safeResult.tipCents, currency) + " (" + safeResult.effectiveTipPercent.toFixed(2) + "% of subtotal)",
      "Grand Total: " + formatCents(safeResult.grandTotalCents, currency)
    ];

    if (safeState.rounding && safeState.rounding !== "exact") {
      var delta = safeResult.roundingDeltaCents;
      var deltaStr = delta > 0
        ? "+" + formatCents(delta, currency) + " surplus"
        : delta < 0
          ? formatCents(delta, currency) + " shortfall"
          : "exact match";
      lines.push("Collected Total: " + formatCents(safeResult.collectedTotalCents, currency) + " (" + deltaStr + ")");
    }

    lines.push("Per-Person Avg: " + formatCents(safeResult.perPersonAverageCents, currency));
    lines.push("");
    lines.push("Per-Diner Breakdown:");

    for (var i = 0; i < safeResult.diners.length; i += 1) {
      var d = safeResult.diners[i];
      var part =
        "- " + d.name + ": " + formatCents(d.exactTotalCents, currency) +
        " (Subtotal " + formatCents(d.subtotalCents, currency) +
        ", Tax " + formatCents(d.taxCents, currency) +
        ", Tip " + formatCents(d.tipCents, currency) + ")";
      if (safeState.rounding && safeState.rounding !== "exact") {
        part += " -> Rounded: " + formatCents(d.roundedTotalCents, currency);
      }
      lines.push(part);
    }

    return lines.join("\n");
  }

  function createPresetState(presetKey) {
    if (presetKey === "cafe") {
      return cloneState({
        title: "Cafe Lunch",
        currency: "USD",
        mode: "equal",
        subtotalInput: "38.50",
        taxMode: "percent",
        taxInput: "8",
        tipPreset: "18",
        tipInput: "18",
        tipBasis: "pre",
        dinerCountInput: "2",
        diners: [
          { id: "d1", name: "" },
          { id: "d2", name: "" }
        ],
        items: [],
        rounding: "exact"
      });
    }

    if (presetKey === "dinner") {
      return cloneState({
        title: "Group Dinner",
        currency: "USD",
        mode: "itemized",
        subtotalInput: "",
        taxMode: "percent",
        taxInput: "8.5",
        tipPreset: "20",
        tipInput: "20",
        tipBasis: "pre",
        dinerCountInput: "4",
        diners: [
          { id: "d1", name: "Maya" },
          { id: "d2", name: "Liam" },
          { id: "d3", name: "Noah" },
          { id: "d4", name: "Priya" }
        ],
        items: [
          {
            id: "item-1",
            name: "Wood-Fired Flatbread",
            priceInput: "16.00",
            qtyInput: "1",
            assignedDinerIds: ["d1", "d2", "d3", "d4"]
          },
          {
            id: "item-2",
            name: "Burrata & Roasted Figs",
            priceInput: "14.50",
            qtyInput: "1",
            assignedDinerIds: ["d1", "d2", "d3", "d4"]
          },
          {
            id: "item-3",
            name: "Rigatoni alla Vodka",
            priceInput: "24.00",
            qtyInput: "1",
            assignedDinerIds: ["d1"]
          },
          {
            id: "item-4",
            name: "Herb Roasted Branzino",
            priceInput: "32.00",
            qtyInput: "1",
            assignedDinerIds: ["d2"]
          },
          {
            id: "item-5",
            name: "Mushroom Risotto",
            priceInput: "26.50",
            qtyInput: "1",
            assignedDinerIds: ["d3", "d4"]
          },
          {
            id: "item-6",
            name: "Sparkling Mineral Water",
            priceInput: "6.00",
            qtyInput: "2",
            assignedDinerIds: ["d1", "d2", "d3", "d4"]
          }
        ],
        rounding: "exact"
      });
    }

    if (presetKey === "takeout") {
      return cloneState({
        title: "Takeout Split",
        currency: "USD",
        mode: "equal",
        subtotalInput: "64.20",
        taxMode: "percent",
        taxInput: "8.875",
        tipPreset: "custom",
        tipInput: "10",
        tipBasis: "post",
        dinerCountInput: "3",
        diners: [
          { id: "d1", name: "" },
          { id: "d2", name: "" },
          { id: "d3", name: "" }
        ],
        items: [],
        rounding: "up_100"
      });
    }

    return cloneState({
      title: "",
      currency: "USD",
      mode: "equal",
      subtotalInput: "",
      taxMode: "percent",
      taxInput: "8.5",
      tipPreset: "18",
      tipInput: "18",
      tipBasis: "pre",
      dinerCountInput: "2",
      diners: [
        { id: "d1", name: "" },
        { id: "d2", name: "" }
      ],
      items: [],
      rounding: "exact"
    });
  }

  function isValidSavedEntry(entry) {
    if (!entry || typeof entry !== "object") {
      return false;
    }
    if (typeof entry.id !== "string" || entry.id.trim() === "") {
      return false;
    }
    if (typeof entry.savedAt !== "string" || entry.savedAt.trim() === "") {
      return false;
    }
    if (typeof entry.title !== "string") {
      return false;
    }
    if (typeof entry.currency !== "string" || !Object.prototype.hasOwnProperty.call(CURRENCY_CONFIG, entry.currency)) {
      return false;
    }
    if (typeof entry.grandTotalCents !== "number" || !Number.isFinite(entry.grandTotalCents) || entry.grandTotalCents < 0) {
      return false;
    }
    if (typeof entry.dinerCount !== "number" || !Number.isInteger(entry.dinerCount) || entry.dinerCount < MIN_DINERS || entry.dinerCount > MAX_DINERS) {
      return false;
    }
    if (!entry.state || typeof entry.state !== "object" || !Array.isArray(entry.state.diners)) {
      return false;
    }
    return true;
  }

  function loadSavedSplits(storage) {
    if (!storage || typeof storage.getItem !== "function") {
      return [];
    }
    try {
      var raw = storage.getItem(STORAGE_KEY);
      if (!raw) {
        return [];
      }
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      var validEntries = [];
      for (var i = 0; i < parsed.length; i += 1) {
        if (isValidSavedEntry(parsed[i])) {
          validEntries.push({
            id: parsed[i].id,
            savedAt: parsed[i].savedAt,
            title: parsed[i].title,
            currency: parsed[i].currency,
            grandTotalCents: Math.round(parsed[i].grandTotalCents),
            dinerCount: parsed[i].dinerCount,
            state: cloneState(parsed[i].state)
          });
        }
      }
      return validEntries;
    } catch (_err) {
      return [];
    }
  }

  function saveSplitToStorage(storage, entry) {
    var existing = loadSavedSplits(storage);
    if (!isValidSavedEntry(entry)) {
      return { ok: false, entries: existing, error: "Invalid split entry." };
    }
    if (!storage || typeof storage.setItem !== "function") {
      return { ok: false, entries: existing, error: "Local storage is unavailable in this browser." };
    }
    var normalized = {
      id: entry.id,
      savedAt: entry.savedAt,
      title: entry.title,
      currency: entry.currency,
      grandTotalCents: Math.round(entry.grandTotalCents),
      dinerCount: entry.dinerCount,
      state: cloneState(entry.state)
    };
    var nextEntries = [normalized].concat(existing.filter(function (item) {
      return item.id !== normalized.id;
    })).slice(0, MAX_SAVED_SPLITS);

    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(nextEntries));
      return { ok: true, entries: nextEntries, error: null };
    } catch (_err) {
      return { ok: false, entries: existing, error: "Could not save split to local storage." };
    }
  }

  function deleteSavedSplit(storage, id) {
    var existing = loadSavedSplits(storage);
    if (!storage || typeof storage.setItem !== "function") {
      return { ok: false, entries: existing, error: "Local storage is unavailable in this browser." };
    }
    var nextEntries = existing.filter(function (item) {
      return item.id !== id;
    });
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(nextEntries));
      return { ok: true, entries: nextEntries, error: null };
    } catch (_err) {
      return { ok: false, entries: existing, error: "Could not update saved splits in local storage." };
    }
  }

  function clearSavedSplits(storage) {
    var existing = loadSavedSplits(storage);
    if (!storage) {
      return { ok: false, entries: existing, error: "Local storage is unavailable in this browser." };
    }
    try {
      if (typeof storage.removeItem === "function") {
        storage.removeItem(STORAGE_KEY);
      } else if (typeof storage.setItem === "function") {
        storage.setItem(STORAGE_KEY, "[]");
      } else {
        return { ok: false, entries: existing, error: "Local storage is unavailable in this browser." };
      }
      return { ok: true, entries: [], error: null };
    } catch (_err) {
      return { ok: false, entries: existing, error: "Could not clear saved splits from local storage." };
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      CURRENCY_CONFIG: CURRENCY_CONFIG,
      MAX_MONEY_CENTS: MAX_MONEY_CENTS,
      STORAGE_KEY: STORAGE_KEY,
      parseMoneyInput: parseMoneyInput,
      parsePercentInput: parsePercentInput,
      parseIntRange: parseIntRange,
      formatCents: formatCents,
      allocateByWeights: allocateByWeights,
      calculateSplit: calculateSplit,
      formatPlainTextSummary: formatPlainTextSummary,
      createPresetState: createPresetState,
      loadSavedSplits: loadSavedSplits,
      saveSplitToStorage: saveSplitToStorage,
      deleteSavedSplit: deleteSavedSplit,
      clearSavedSplits: clearSavedSplits
    };
  }

  if (typeof document !== "undefined") {
    var initApp = function () {
      var state = createPresetState("default");
      var savedEntries = [];
      var itemCounter = 100;
      var statusTimerId = null;

      var dom = {
        billTitle: document.getElementById("bill-title"),
        currencySelect: document.getElementById("currency-select"),
        modeEqual: document.getElementById("mode-equal"),
        modeItemized: document.getElementById("mode-itemized"),
        equalSection: document.getElementById("equal-section"),
        itemizedSection: document.getElementById("itemized-section"),
        subtotalInput: document.getElementById("subtotal-input"),
        subtotalError: document.getElementById("subtotal-error"),
        itemizedSubtotalReadout: document.getElementById("itemized-subtotal-readout"),
        btnAddItem: document.getElementById("btn-add-item"),
        itemsList: document.getElementById("items-list"),
        taxModePercent: document.getElementById("tax-mode-percent"),
        taxModeFixed: document.getElementById("tax-mode-fixed"),
        taxInput: document.getElementById("tax-input"),
        taxError: document.getElementById("tax-error"),
        tipBasisPre: document.getElementById("tip-basis-pre"),
        tipBasisPost: document.getElementById("tip-basis-post"),
        tipPresetButtons: Array.prototype.slice.call(document.querySelectorAll("[data-tip-preset]")),
        tipPresetCustom: document.getElementById("tip-preset-custom"),
        tipInput: document.getElementById("tip-input"),
        tipError: document.getElementById("tip-error"),
        btnDinerDec: document.getElementById("btn-diner-dec"),
        dinerCountInput: document.getElementById("diner-count-input"),
        btnDinerInc: document.getElementById("btn-diner-inc"),
        dinerCountError: document.getElementById("diner-count-error"),
        dinersList: document.getElementById("diners-list"),
        roundExact: document.getElementById("round-exact"),
        roundHalf: document.getElementById("round-half"),
        roundUp: document.getElementById("round-up"),
        presetButtons: Array.prototype.slice.call(document.querySelectorAll("[data-preset]")),
        btnReset: document.getElementById("btn-reset"),
        validationBanner: document.getElementById("validation-banner"),
        summaryGrandTotal: document.getElementById("summary-grand-total"),
        summaryPerPerson: document.getElementById("summary-per-person"),
        summarySubtotal: document.getElementById("summary-subtotal"),
        summaryTax: document.getElementById("summary-tax"),
        summaryTip: document.getElementById("summary-tip"),
        summaryTipEffective: document.getElementById("summary-tip-effective"),
        summaryRoundingRow: document.getElementById("summary-rounding-row"),
        summaryRoundingDelta: document.getElementById("summary-rounding-delta"),
        summaryCollectedTotal: document.getElementById("summary-collected-total"),
        dinerBreakdown: document.getElementById("diner-breakdown"),
        btnSaveSplit: document.getElementById("btn-save-split"),
        btnCopySummary: document.getElementById("btn-copy-summary"),
        btnPrint: document.getElementById("btn-print"),
        actionStatus: document.getElementById("action-status"),
        savedCount: document.getElementById("saved-count"),
        btnClearSaved: document.getElementById("btn-clear-saved"),
        savedEmpty: document.getElementById("saved-empty"),
        savedList: document.getElementById("saved-list")
      };

      function getSafeLocalStorage() {
        try {
          return root.localStorage || null;
        } catch (_err) {
          return null;
        }
      }

      function nextItemId() {
        itemCounter += 1;
        return "item-" + Date.now() + "-" + itemCounter;
      }

      function setActionStatus(message, isError) {
        if (!dom.actionStatus) {
          return;
        }
        dom.actionStatus.textContent = message || "";
        dom.actionStatus.classList.toggle("is-error", Boolean(isError));
        if (statusTimerId !== null) {
          root.clearTimeout(statusTimerId);
          statusTimerId = null;
        }
        if (message) {
          statusTimerId = root.setTimeout(function () {
            if (dom.actionStatus) {
              dom.actionStatus.textContent = "";
              dom.actionStatus.classList.remove("is-error");
            }
            statusTimerId = null;
          }, 4500);
        }
      }

      function ensureTaxUnitAffix() {
        if (!dom.taxInput || !dom.taxInput.parentElement) {
          return;
        }
        var wrap = dom.taxInput.parentElement;
        var unitEl = wrap.querySelector("[data-tax-unit]");
        if (!unitEl) {
          unitEl = document.createElement("span");
          unitEl.setAttribute("data-tax-unit", "");
          unitEl.setAttribute("aria-hidden", "true");
          wrap.appendChild(unitEl);
        }
        var cfg = getCurrencyConfig(state.currency);
        if (state.taxMode === "fixed") {
          unitEl.className = "input-prefix";
          unitEl.textContent = cfg.symbol;
          dom.taxInput.classList.add("has-prefix");
          dom.taxInput.classList.remove("has-suffix");
          dom.taxInput.placeholder = "0.00";
          wrap.insertBefore(unitEl, dom.taxInput);
        } else {
          unitEl.className = "input-suffix";
          unitEl.textContent = "%";
          dom.taxInput.classList.add("has-suffix");
          dom.taxInput.classList.remove("has-prefix");
          dom.taxInput.placeholder = "0";
          wrap.appendChild(unitEl);
        }
      }

      function updateCurrencySymbols() {
        var cfg = getCurrencyConfig(state.currency);
        var symbolNodes = document.querySelectorAll("[data-currency-symbol]");
        for (var i = 0; i < symbolNodes.length; i += 1) {
          symbolNodes[i].textContent = cfg.symbol;
        }
        ensureTaxUnitAffix();
      }

      function syncTipPresetButtons() {
        var trimmed = state.tipInput.trim();
        var matchedPreset = TIP_PRESET_VALUES.indexOf(trimmed) !== -1 ? trimmed : "custom";
        if (state.tipPreset !== "custom" && TIP_PRESET_VALUES.indexOf(state.tipPreset) !== -1 && trimmed === state.tipPreset) {
          matchedPreset = state.tipPreset;
        } else {
          state.tipPreset = matchedPreset;
        }
        for (var i = 0; i < dom.tipPresetButtons.length; i += 1) {
          var btn = dom.tipPresetButtons[i];
          var val = btn.getAttribute("data-tip-preset");
          btn.setAttribute("aria-pressed", val === state.tipPreset ? "true" : "false");
        }
      }

      function syncStaticControlsFromState() {
        if (dom.billTitle) {
          dom.billTitle.value = state.title;
        }
        if (dom.currencySelect) {
          dom.currencySelect.value = state.currency;
        }

        var isItemized = state.mode === "itemized";
        if (dom.modeEqual) {
          dom.modeEqual.setAttribute("aria-selected", isItemized ? "false" : "true");
        }
        if (dom.modeItemized) {
          dom.modeItemized.setAttribute("aria-selected", isItemized ? "true" : "false");
        }
        if (dom.equalSection) {
          dom.equalSection.hidden = isItemized;
        }
        if (dom.itemizedSection) {
          dom.itemizedSection.hidden = !isItemized;
        }

        if (dom.subtotalInput) {
          dom.subtotalInput.value = state.subtotalInput;
        }
        if (dom.taxModePercent) {
          dom.taxModePercent.setAttribute("aria-pressed", state.taxMode === "percent" ? "true" : "false");
        }
        if (dom.taxModeFixed) {
          dom.taxModeFixed.setAttribute("aria-pressed", state.taxMode === "fixed" ? "true" : "false");
        }
        if (dom.taxInput) {
          dom.taxInput.value = state.taxInput;
        }

        if (dom.tipBasisPre) {
          dom.tipBasisPre.setAttribute("aria-pressed", state.tipBasis === "pre" ? "true" : "false");
        }
        if (dom.tipBasisPost) {
          dom.tipBasisPost.setAttribute("aria-pressed", state.tipBasis === "post" ? "true" : "false");
        }
        if (dom.tipInput) {
          dom.tipInput.value = state.tipInput;
        }
        syncTipPresetButtons();

        if (dom.dinerCountInput) {
          dom.dinerCountInput.value = state.dinerCountInput;
        }
        updateStepperButtons();

        if (dom.roundExact) {
          dom.roundExact.setAttribute("aria-pressed", state.rounding === "exact" ? "true" : "false");
        }
        if (dom.roundHalf) {
          dom.roundHalf.setAttribute("aria-pressed", state.rounding === "nearest_50" ? "true" : "false");
        }
        if (dom.roundUp) {
          dom.roundUp.setAttribute("aria-pressed", state.rounding === "up_100" ? "true" : "false");
        }

        updateCurrencySymbols();
      }

      function updateStepperButtons() {
        var count = state.diners.length;
        if (dom.btnDinerDec) {
          dom.btnDinerDec.disabled = count <= MIN_DINERS;
        }
        if (dom.btnDinerInc) {
          dom.btnDinerInc.disabled = count >= MAX_DINERS;
        }
      }

      function resizeDiners(targetCount) {
        var clamped = Math.max(MIN_DINERS, Math.min(MAX_DINERS, targetCount));
        var currentLen = state.diners.length;
        var i;
        if (clamped > currentLen) {
          for (i = currentLen; i < clamped; i += 1) {
            state.diners.push({
              id: "d" + (i + 1),
              name: ""
            });
          }
        } else if (clamped < currentLen) {
          state.diners = state.diners.slice(0, clamped);
          var activeIds = {};
          for (i = 0; i < state.diners.length; i += 1) {
            activeIds[state.diners[i].id] = true;
          }
          for (i = 0; i < state.items.length; i += 1) {
            state.items[i].assignedDinerIds = state.items[i].assignedDinerIds.filter(function (id) {
              return Boolean(activeIds[id]);
            });
          }
        }
        updateStepperButtons();
      }

      function renderDinersList() {
        if (!dom.dinersList) {
          return;
        }
        dom.dinersList.innerHTML = "";
        var frag = document.createDocumentFragment();
        for (var i = 0; i < state.diners.length; i += 1) {
          var diner = state.diners[i];
          var wrap = document.createElement("div");
          wrap.className = "diner-chip-field";
          wrap.setAttribute("data-diner-field", diner.id);

          var label = document.createElement("label");
          label.className = "sr-only";
          label.setAttribute("for", "diner-name-" + diner.id);
          label.textContent = "Diner " + (i + 1) + " name";

          var indexBadge = document.createElement("span");
          indexBadge.className = "diner-index";
          indexBadge.setAttribute("aria-hidden", "true");
          indexBadge.textContent = String(i + 1);

          var input = document.createElement("input");
          input.id = "diner-name-" + diner.id;
          input.className = "field-input diner-name-input";
          input.type = "text";
          input.maxLength = 40;
          input.placeholder = "Diner " + (i + 1);
          input.setAttribute("data-diner-name", diner.id);
          input.autocomplete = "off";
          input.value = diner.name;

          wrap.appendChild(label);
          wrap.appendChild(indexBadge);
          wrap.appendChild(input);
          frag.appendChild(wrap);
        }
        dom.dinersList.appendChild(frag);
      }

      function renderItemsList(result) {
        if (!dom.itemsList) {
          return;
        }
        dom.itemsList.innerHTML = "";
        if (state.items.length === 0) {
          var empty = document.createElement("p");
          empty.className = "items-empty";
          empty.textContent = "No line items yet. Select Add Item to add dishes or shared charges.";
          dom.itemsList.appendChild(empty);
          return;
        }

        var cfg = getCurrencyConfig(state.currency);
        var frag = document.createDocumentFragment();

        for (var i = 0; i < state.items.length; i += 1) {
          var item = state.items[i];
          var rowErr = result.errors.items[item.id] || null;
          var fieldErr = result.errors.itemFields[item.id] || { price: null, qty: null, assign: null };
          var lineTotal = Object.prototype.hasOwnProperty.call(result.itemLineTotals, item.id)
            ? result.itemLineTotals[item.id]
            : 0;

          var article = document.createElement("article");
          article.className = rowErr ? "item-row item-row-invalid" : "item-row";
          article.setAttribute("data-item-row", item.id);

          var fieldsRow = document.createElement("div");
          fieldsRow.className = "item-row-fields";

          // Name field
          var nameField = document.createElement("div");
          nameField.className = "item-field item-field-name";
          var nameLabel = document.createElement("label");
          nameLabel.className = "field-mini-label";
          nameLabel.setAttribute("for", "item-name-" + item.id);
          nameLabel.textContent = "Item";
          var nameInput = document.createElement("input");
          nameInput.id = "item-name-" + item.id;
          nameInput.className = "field-input";
          nameInput.type = "text";
          nameInput.maxLength = 60;
          nameInput.placeholder = "Item " + (i + 1);
          nameInput.setAttribute("data-item-name", item.id);
          nameInput.autocomplete = "off";
          nameInput.value = item.name;
          nameField.appendChild(nameLabel);
          nameField.appendChild(nameInput);

          // Price field
          var priceField = document.createElement("div");
          priceField.className = "item-field item-field-price";
          var priceLabel = document.createElement("label");
          priceLabel.className = "field-mini-label";
          priceLabel.setAttribute("for", "item-price-" + item.id);
          priceLabel.appendChild(document.createTextNode("Price ("));
          var priceSym = document.createElement("span");
          priceSym.setAttribute("data-currency-symbol", "");
          priceSym.textContent = cfg.symbol;
          priceLabel.appendChild(priceSym);
          priceLabel.appendChild(document.createTextNode(")"));

          var priceInput = document.createElement("input");
          priceInput.id = "item-price-" + item.id;
          priceInput.className = "field-input mono-input";
          priceInput.type = "text";
          priceInput.inputMode = "decimal";
          priceInput.placeholder = "0.00";
          priceInput.setAttribute("data-item-price", item.id);
          priceInput.autocomplete = "off";
          priceInput.value = item.priceInput;
          if (fieldErr.price) {
            priceInput.setAttribute("aria-invalid", "true");
          }
          priceField.appendChild(priceLabel);
          priceField.appendChild(priceInput);

          // Qty field
          var qtyField = document.createElement("div");
          qtyField.className = "item-field item-field-qty";
          var qtyLabel = document.createElement("label");
          qtyLabel.className = "field-mini-label";
          qtyLabel.setAttribute("for", "item-qty-" + item.id);
          qtyLabel.textContent = "Qty";
          var qtyInput = document.createElement("input");
          qtyInput.id = "item-qty-" + item.id;
          qtyInput.className = "field-input mono-input";
          qtyInput.type = "text";
          qtyInput.inputMode = "numeric";
          qtyInput.placeholder = "1";
          qtyInput.setAttribute("data-item-qty", item.id);
          qtyInput.autocomplete = "off";
          qtyInput.value = item.qtyInput;
          if (fieldErr.qty) {
            qtyInput.setAttribute("aria-invalid", "true");
          }
          qtyField.appendChild(qtyLabel);
          qtyField.appendChild(qtyInput);

          // Line total
          var totalField = document.createElement("div");
          totalField.className = "item-field item-field-total";
          var totalMiniLabel = document.createElement("span");
          totalMiniLabel.className = "field-mini-label";
          totalMiniLabel.textContent = "Line";
          var totalSpan = document.createElement("span");
          totalSpan.className = "item-line-total";
          totalSpan.setAttribute("data-item-total", item.id);
          totalSpan.textContent = formatCents(lineTotal, state.currency);
          totalField.appendChild(totalMiniLabel);
          totalField.appendChild(totalSpan);

          // Actions
          var actionsDiv = document.createElement("div");
          actionsDiv.className = "item-row-actions";
          var assignAllBtn = document.createElement("button");
          assignAllBtn.type = "button";
          assignAllBtn.className = "btn btn-subtle btn-xs";
          assignAllBtn.setAttribute("data-item-assign-all", item.id);
          assignAllBtn.textContent = "All";

          var removeBtn = document.createElement("button");
          removeBtn.type = "button";
          removeBtn.className = "btn btn-danger-ghost btn-xs";
          removeBtn.setAttribute("data-item-remove", item.id);
          removeBtn.setAttribute("aria-label", "Remove " + resolveItemDisplayName(item, i));
          removeBtn.textContent = "Remove";

          actionsDiv.appendChild(assignAllBtn);
          actionsDiv.appendChild(removeBtn);

          fieldsRow.appendChild(nameField);
          fieldsRow.appendChild(priceField);
          fieldsRow.appendChild(qtyField);
          fieldsRow.appendChild(totalField);
          fieldsRow.appendChild(actionsDiv);
          article.appendChild(fieldsRow);

          // Assignees
          var assigneesBlock = document.createElement("div");
          assigneesBlock.className = "item-assignees";
          var assigneesLabel = document.createElement("span");
          assigneesLabel.className = "item-assignees-label";
          assigneesLabel.textContent = "Split between";

          var assigneeList = document.createElement("div");
          assigneeList.className = "item-assignee-list";
          for (var j = 0; j < state.diners.length; j += 1) {
            var diner = state.diners[j];
            var isAssigned = item.assignedDinerIds.indexOf(diner.id) !== -1;
            var toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "assignee-toggle";
            toggleBtn.setAttribute("data-assign-diner", diner.id);
            toggleBtn.setAttribute("data-item-id", item.id);
            toggleBtn.setAttribute("aria-pressed", isAssigned ? "true" : "false");
            toggleBtn.textContent = resolveDinerDisplayName(diner, j);
            assigneeList.appendChild(toggleBtn);
          }

          assigneesBlock.appendChild(assigneesLabel);
          assigneesBlock.appendChild(assigneeList);
          article.appendChild(assigneesBlock);

          // Error message
          var errorEl = document.createElement("p");
          errorEl.className = "field-error";
          errorEl.setAttribute("data-item-error", item.id);
          errorEl.setAttribute("role", "alert");
          if (rowErr) {
            errorEl.hidden = false;
            errorEl.textContent = rowErr;
          } else {
            errorEl.hidden = true;
            errorEl.textContent = "";
          }
          article.appendChild(errorEl);

          frag.appendChild(article);
        }

        dom.itemsList.appendChild(frag);
      }

      function updateItemsDisplayInPlace(result) {
        if (!dom.itemsList) {
          return;
        }
        for (var i = 0; i < state.items.length; i += 1) {
          var item = state.items[i];
          var rowEl = dom.itemsList.querySelector('[data-item-row="' + item.id + '"]');
          if (!rowEl) {
            continue;
          }
          var rowErr = result.errors.items[item.id] || null;
          var fieldErr = result.errors.itemFields[item.id] || { price: null, qty: null, assign: null };
          var lineTotal = Object.prototype.hasOwnProperty.call(result.itemLineTotals, item.id)
            ? result.itemLineTotals[item.id]
            : 0;

          rowEl.classList.toggle("item-row-invalid", Boolean(rowErr));

          var totalEl = rowEl.querySelector('[data-item-total="' + item.id + '"]');
          if (totalEl) {
            totalEl.textContent = formatCents(lineTotal, state.currency);
          }

          var priceInput = rowEl.querySelector('[data-item-price="' + item.id + '"]');
          if (priceInput) {
            if (fieldErr.price) {
              priceInput.setAttribute("aria-invalid", "true");
            } else {
              priceInput.removeAttribute("aria-invalid");
            }
          }

          var qtyInput = rowEl.querySelector('[data-item-qty="' + item.id + '"]');
          if (qtyInput) {
            if (fieldErr.qty) {
              qtyInput.setAttribute("aria-invalid", "true");
            } else {
              qtyInput.removeAttribute("aria-invalid");
            }
          }

          var removeBtn = rowEl.querySelector('[data-item-remove="' + item.id + '"]');
          if (removeBtn) {
            removeBtn.setAttribute("aria-label", "Remove " + resolveItemDisplayName(item, i));
          }

          var errEl = rowEl.querySelector('[data-item-error="' + item.id + '"]');
          if (errEl) {
            errEl.hidden = !rowErr;
            errEl.textContent = rowErr || "";
          }

          for (var j = 0; j < state.diners.length; j += 1) {
            var diner = state.diners[j];
            var assignBtn = rowEl.querySelector('[data-assign-diner="' + diner.id + '"]');
            if (assignBtn) {
              var isAssigned = item.assignedDinerIds.indexOf(diner.id) !== -1;
              assignBtn.setAttribute("aria-pressed", isAssigned ? "true" : "false");
              assignBtn.textContent = resolveDinerDisplayName(diner, j);
            }
          }
        }
      }

      function updateItemAssigneeLabelsInPlace() {
        if (!dom.itemsList) {
          return;
        }
        for (var j = 0; j < state.diners.length; j += 1) {
          var diner = state.diners[j];
          var label = resolveDinerDisplayName(diner, j);
          var btns = dom.itemsList.querySelectorAll('[data-assign-diner="' + diner.id + '"]');
          for (var k = 0; k < btns.length; k += 1) {
            btns[k].textContent = label;
          }
        }
      }

      function renderFieldError(inputEl, errorEl, errorText) {
        if (inputEl) {
          if (errorText) {
            inputEl.setAttribute("aria-invalid", "true");
          } else {
            inputEl.removeAttribute("aria-invalid");
          }
        }
        if (errorEl) {
          errorEl.hidden = !errorText;
          errorEl.textContent = errorText || "";
        }
      }

      function renderLedgerAndValidation(result) {
        renderFieldError(dom.subtotalInput, dom.subtotalError, state.mode === "equal" ? result.errors.subtotal : null);
        renderFieldError(dom.taxInput, dom.taxError, result.errors.tax);
        renderFieldError(dom.tipInput, dom.tipError, result.errors.tip);
        renderFieldError(dom.dinerCountInput, dom.dinerCountError, result.errors.dinerCount);

        if (dom.itemizedSubtotalReadout) {
          dom.itemizedSubtotalReadout.textContent = formatCents(result.subtotalCents, state.currency);
        }

        if (dom.validationBanner) {
          if (result.valid) {
            dom.validationBanner.hidden = true;
            dom.validationBanner.textContent = "";
          } else {
            dom.validationBanner.hidden = false;
            dom.validationBanner.textContent = result.errors.summaryMessages.join(" ");
          }
        }

        if (dom.summaryGrandTotal) {
          dom.summaryGrandTotal.textContent = formatCents(result.grandTotalCents, state.currency);
        }
        if (dom.summaryPerPerson) {
          dom.summaryPerPerson.textContent = formatCents(result.perPersonAverageCents, state.currency);
        }
        if (dom.summarySubtotal) {
          dom.summarySubtotal.textContent = formatCents(result.subtotalCents, state.currency);
        }
        if (dom.summaryTax) {
          dom.summaryTax.textContent = formatCents(result.taxCents, state.currency);
        }
        if (dom.summaryTip) {
          dom.summaryTip.textContent = formatCents(result.tipCents, state.currency);
        }
        if (dom.summaryTipEffective) {
          dom.summaryTipEffective.textContent = "(" + result.effectiveTipPercent.toFixed(2) + "% of subtotal)";
        }

        var showRounding = state.rounding !== "exact";
        if (dom.summaryRoundingRow) {
          dom.summaryRoundingRow.hidden = !showRounding;
        }
        if (showRounding) {
          if (dom.summaryCollectedTotal) {
            dom.summaryCollectedTotal.textContent = formatCents(result.collectedTotalCents, state.currency);
          }
          if (dom.summaryRoundingDelta) {
            var delta = result.roundingDeltaCents;
            if (delta > 0) {
              dom.summaryRoundingDelta.textContent = "(+" + formatCents(delta, state.currency) + " surplus)";
            } else if (delta < 0) {
              dom.summaryRoundingDelta.textContent = "(" + formatCents(delta, state.currency) + " shortfall)";
            } else {
              dom.summaryRoundingDelta.textContent = "(exact match)";
            }
          }
        }

        if (dom.dinerBreakdown) {
          dom.dinerBreakdown.innerHTML = "";
          var frag = document.createDocumentFragment();
          for (var i = 0; i < result.diners.length; i += 1) {
            var d = result.diners[i];
            var row = document.createElement("div");
            row.className = "breakdown-row";
            row.setAttribute("data-breakdown-row", d.id);

            var header = document.createElement("div");
            header.className = "breakdown-row-header";

            var nameSpan = document.createElement("span");
            nameSpan.className = "breakdown-name";
            nameSpan.textContent = d.name;

            var totalsDiv = document.createElement("div");
            totalsDiv.className = "breakdown-totals";

            var exactSpan = document.createElement("span");
            exactSpan.className = "breakdown-exact";
            exactSpan.textContent = formatCents(d.exactTotalCents, state.currency);
            totalsDiv.appendChild(exactSpan);

            if (showRounding) {
              var roundedSpan = document.createElement("span");
              roundedSpan.className = "breakdown-rounded";
              roundedSpan.textContent = "Rounded: " + formatCents(d.roundedTotalCents, state.currency);
              totalsDiv.appendChild(roundedSpan);
            }

            header.appendChild(nameSpan);
            header.appendChild(totalsDiv);

            var meta = document.createElement("div");
            meta.className = "breakdown-meta";

            var parts = [
              { label: "Subtotal ", value: formatCents(d.subtotalCents, state.currency) },
              { label: "Tax ", value: formatCents(d.taxCents, state.currency) },
              { label: "Tip ", value: formatCents(d.tipCents, state.currency) }
            ];
            for (var p = 0; p < parts.length; p += 1) {
              var partSpan = document.createElement("span");
              partSpan.className = "breakdown-part";
              partSpan.appendChild(document.createTextNode(parts[p].label));
              var strong = document.createElement("strong");
              strong.textContent = parts[p].value;
              partSpan.appendChild(strong);
              meta.appendChild(partSpan);
            }

            row.appendChild(header);
            row.appendChild(meta);
            frag.appendChild(row);
          }
          dom.dinerBreakdown.appendChild(frag);
        }

        if (dom.btnSaveSplit) {
          dom.btnSaveSplit.disabled = !result.valid || result.grandTotalCents <= 0;
        }
      }

      function renderSavedList() {
        if (dom.savedCount) {
          dom.savedCount.textContent = savedEntries.length + " saved";
        }
        if (dom.btnClearSaved) {
          dom.btnClearSaved.hidden = savedEntries.length === 0;
        }
        if (dom.savedEmpty) {
          dom.savedEmpty.hidden = savedEntries.length > 0;
        }
        if (!dom.savedList) {
          return;
        }
        dom.savedList.innerHTML = "";
        if (savedEntries.length === 0) {
          return;
        }
        var frag = document.createDocumentFragment();
        for (var i = 0; i < savedEntries.length; i += 1) {
          var entry = savedEntries[i];
          var card = document.createElement("article");
          card.className = "saved-card";
          card.setAttribute("data-saved-id", entry.id);

          var mainDiv = document.createElement("div");
          mainDiv.className = "saved-card-main";

          var titleEl = document.createElement("h3");
          titleEl.className = "saved-card-title";
          titleEl.textContent = entry.title || "Untitled Split";

          var metaEl = document.createElement("p");
          metaEl.className = "saved-card-meta";

          var totalSpan = document.createElement("span");
          totalSpan.className = "saved-meta-total";
          totalSpan.textContent = formatCents(entry.grandTotalCents, entry.currency);

          var dinerSpan = document.createElement("span");
          dinerSpan.className = "saved-meta-item";
          dinerSpan.textContent = entry.dinerCount + (entry.dinerCount === 1 ? " diner" : " diners");

          var dateSpan = document.createElement("span");
          dateSpan.className = "saved-meta-item";
          var parsedDate = new Date(entry.savedAt);
          dateSpan.textContent = isNaN(parsedDate.getTime())
            ? entry.savedAt
            : parsedDate.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

          metaEl.appendChild(totalSpan);
          metaEl.appendChild(dinerSpan);
          metaEl.appendChild(dateSpan);

          mainDiv.appendChild(titleEl);
          mainDiv.appendChild(metaEl);

          var actionsDiv = document.createElement("div");
          actionsDiv.className = "saved-card-actions";

          var loadBtn = document.createElement("button");
          loadBtn.type = "button";
          loadBtn.className = "btn btn-secondary btn-sm";
          loadBtn.setAttribute("data-load-saved", entry.id);
          loadBtn.textContent = "Load";

          var deleteBtn = document.createElement("button");
          deleteBtn.type = "button";
          deleteBtn.className = "btn btn-danger-ghost btn-sm";
          deleteBtn.setAttribute("data-delete-saved", entry.id);
          deleteBtn.textContent = "Delete";

          actionsDiv.appendChild(loadBtn);
          actionsDiv.appendChild(deleteBtn);

          card.appendChild(mainDiv);
          card.appendChild(actionsDiv);
          frag.appendChild(card);
        }
        dom.savedList.appendChild(frag);
      }

      function fullRender() {
        syncStaticControlsFromState();
        var result = calculateSplit(state);
        renderDinersList();
        renderItemsList(result);
        renderLedgerAndValidation(result);
      }

      function recalculateAndUpdateLedger() {
        var result = calculateSplit(state);
        renderLedgerAndValidation(result);
        return result;
      }

      function findItemById(itemId) {
        for (var i = 0; i < state.items.length; i += 1) {
          if (state.items[i].id === itemId) {
            return state.items[i];
          }
        }
        return null;
      }

      function copyWithTextareaFallback(text) {
        try {
          var ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("readonly", "");
          ta.style.position = "fixed";
          ta.style.top = "-9999px";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.select();
          var copied = document.execCommand("copy");
          document.body.removeChild(ta);
          return Boolean(copied);
        } catch (_err) {
          return false;
        }
      }

      function handleCopySummary() {
        var result = calculateSplit(state);
        var summaryText = formatPlainTextSummary(state, result);

        if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          try {
            Promise.resolve(navigator.clipboard.writeText(summaryText))
              .then(function () {
                setActionStatus("Summary copied to clipboard.", false);
              })
              .catch(function () {
                if (copyWithTextareaFallback(summaryText)) {
                  setActionStatus("Summary copied to clipboard.", false);
                } else {
                  setActionStatus("Clipboard access is unavailable in this context.", true);
                }
              });
            return;
          } catch (_err) {
            // Fall through to textarea fallback
          }
        }

        if (copyWithTextareaFallback(summaryText)) {
          setActionStatus("Summary copied to clipboard.", false);
        } else {
          setActionStatus("Clipboard access is unavailable in this context.", true);
        }
      }

      // Bind static input & control events
      if (dom.billTitle) {
        dom.billTitle.addEventListener("input", function (e) {
          state.title = e.target.value;
        });
      }

      if (dom.currencySelect) {
        dom.currencySelect.addEventListener("change", function (e) {
          state.currency = getCurrencyConfig(e.target.value).code;
          updateCurrencySymbols();
          var result = calculateSplit(state);
          updateItemsDisplayInPlace(result);
          renderLedgerAndValidation(result);
        });
      }

      function setMode(nextMode) {
        if (state.mode === nextMode) {
          return;
        }
        state.mode = nextMode;
        syncStaticControlsFromState();
        var result = calculateSplit(state);
        if (nextMode === "itemized") {
          renderItemsList(result);
        }
        renderLedgerAndValidation(result);
      }

      if (dom.modeEqual) {
        dom.modeEqual.addEventListener("click", function () {
          setMode("equal");
        });
      }
      if (dom.modeItemized) {
        dom.modeItemized.addEventListener("click", function () {
          setMode("itemized");
        });
      }

      if (dom.subtotalInput) {
        dom.subtotalInput.addEventListener("input", function (e) {
          state.subtotalInput = e.target.value;
          recalculateAndUpdateLedger();
        });
      }

      if (dom.btnAddItem) {
        dom.btnAddItem.addEventListener("click", function () {
          var newId = nextItemId();
          var allDinerIds = state.diners.map(function (d) { return d.id; });
          state.items.push({
            id: newId,
            name: "",
            priceInput: "",
            qtyInput: "1",
            assignedDinerIds: allDinerIds
          });
          var result = calculateSplit(state);
          renderItemsList(result);
          renderLedgerAndValidation(result);
          var newNameInput = dom.itemsList && dom.itemsList.querySelector('[data-item-name="' + newId + '"]');
          if (newNameInput) {
            newNameInput.focus();
          }
        });
      }

      if (dom.itemsList) {
        dom.itemsList.addEventListener("input", function (e) {
          var target = e.target;
          if (!target || !target.getAttribute) {
            return;
          }
          var nameId = target.getAttribute("data-item-name");
          if (nameId) {
            var namedItem = findItemById(nameId);
            if (namedItem) {
              namedItem.name = target.value;
              var resName = calculateSplit(state);
              updateItemsDisplayInPlace(resName);
              renderLedgerAndValidation(resName);
            }
            return;
          }

          var priceId = target.getAttribute("data-item-price");
          if (priceId) {
            var pricedItem = findItemById(priceId);
            if (pricedItem) {
              pricedItem.priceInput = target.value;
              var resPrice = calculateSplit(state);
              updateItemsDisplayInPlace(resPrice);
              renderLedgerAndValidation(resPrice);
            }
            return;
          }

          var qtyId = target.getAttribute("data-item-qty");
          if (qtyId) {
            var qtyItem = findItemById(qtyId);
            if (qtyItem) {
              qtyItem.qtyInput = target.value;
              var resQty = calculateSplit(state);
              updateItemsDisplayInPlace(resQty);
              renderLedgerAndValidation(resQty);
            }
          }
        });

        dom.itemsList.addEventListener("click", function (e) {
          var btn = e.target && e.target.closest ? e.target.closest("button") : null;
          if (!btn) {
            return;
          }

          var removeId = btn.getAttribute("data-item-remove");
          if (removeId) {
            state.items = state.items.filter(function (item) {
              return item.id !== removeId;
            });
            var resRemoved = calculateSplit(state);
            renderItemsList(resRemoved);
            renderLedgerAndValidation(resRemoved);
            if (dom.btnAddItem) {
              dom.btnAddItem.focus();
            }
            return;
          }

          var assignAllId = btn.getAttribute("data-item-assign-all");
          if (assignAllId) {
            var allItem = findItemById(assignAllId);
            if (allItem) {
              allItem.assignedDinerIds = state.diners.map(function (d) { return d.id; });
              var resAll = calculateSplit(state);
              updateItemsDisplayInPlace(resAll);
              renderLedgerAndValidation(resAll);
            }
            return;
          }

          var dinerId = btn.getAttribute("data-assign-diner");
          var itemId = btn.getAttribute("data-item-id");
          if (dinerId && itemId) {
            var item = findItemById(itemId);
            if (item) {
              var existingIdx = item.assignedDinerIds.indexOf(dinerId);
              if (existingIdx === -1) {
                item.assignedDinerIds.push(dinerId);
              } else {
                item.assignedDinerIds.splice(existingIdx, 1);
              }
              var resAssign = calculateSplit(state);
              updateItemsDisplayInPlace(resAssign);
              renderLedgerAndValidation(resAssign);
            }
          }
        });
      }

      function setTaxMode(nextTaxMode) {
        if (state.taxMode === nextTaxMode) {
          return;
        }
        state.taxMode = nextTaxMode;
        syncStaticControlsFromState();
        recalculateAndUpdateLedger();
      }

      if (dom.taxModePercent) {
        dom.taxModePercent.addEventListener("click", function () {
          setTaxMode("percent");
        });
      }
      if (dom.taxModeFixed) {
        dom.taxModeFixed.addEventListener("click", function () {
          setTaxMode("fixed");
        });
      }
      if (dom.taxInput) {
        dom.taxInput.addEventListener("input", function (e) {
          state.taxInput = e.target.value;
          recalculateAndUpdateLedger();
        });
      }

      function setTipBasis(nextBasis) {
        if (state.tipBasis === nextBasis) {
          return;
        }
        state.tipBasis = nextBasis;
        syncStaticControlsFromState();
        recalculateAndUpdateLedger();
      }

      if (dom.tipBasisPre) {
        dom.tipBasisPre.addEventListener("click", function () {
          setTipBasis("pre");
        });
      }
      if (dom.tipBasisPost) {
        dom.tipBasisPost.addEventListener("click", function () {
          setTipBasis("post");
        });
      }

      for (var t = 0; t < dom.tipPresetButtons.length; t += 1) {
        dom.tipPresetButtons[t].addEventListener("click", function (e) {
          var presetVal = e.currentTarget.getAttribute("data-tip-preset");
          if (presetVal === "custom") {
            state.tipPreset = "custom";
            for (var b = 0; b < dom.tipPresetButtons.length; b += 1) {
              var btn = dom.tipPresetButtons[b];
              btn.setAttribute("aria-pressed", btn.getAttribute("data-tip-preset") === "custom" ? "true" : "false");
            }
            if (dom.tipInput) {
              dom.tipInput.focus();
              dom.tipInput.select();
            }
            return;
          }
          state.tipPreset = presetVal;
          state.tipInput = presetVal;
          if (dom.tipInput) {
            dom.tipInput.value = presetVal;
          }
          syncTipPresetButtons();
          recalculateAndUpdateLedger();
        });
      }

      if (dom.tipInput) {
        dom.tipInput.addEventListener("input", function (e) {
          state.tipInput = e.target.value;
          var trimmed = state.tipInput.trim();
          state.tipPreset = TIP_PRESET_VALUES.indexOf(trimmed) !== -1 ? trimmed : "custom";
          syncTipPresetButtons();
          recalculateAndUpdateLedger();
        });
      }

      function applyDinerCountChange(newCount) {
        var clamped = Math.max(MIN_DINERS, Math.min(MAX_DINERS, newCount));
        state.dinerCountInput = String(clamped);
        if (dom.dinerCountInput) {
          dom.dinerCountInput.value = state.dinerCountInput;
        }
        resizeDiners(clamped);
        var result = calculateSplit(state);
        renderDinersList();
        renderItemsList(result);
        renderLedgerAndValidation(result);
      }

      if (dom.btnDinerDec) {
        dom.btnDinerDec.addEventListener("click", function () {
          applyDinerCountChange(state.diners.length - 1);
        });
      }
      if (dom.btnDinerInc) {
        dom.btnDinerInc.addEventListener("click", function () {
          applyDinerCountChange(state.diners.length + 1);
        });
      }
      if (dom.dinerCountInput) {
        dom.dinerCountInput.addEventListener("input", function (e) {
          state.dinerCountInput = e.target.value;
          var parsed = parseIntRange(state.dinerCountInput, MIN_DINERS, MAX_DINERS, "Diner count");
          if (parsed.valid && parsed.value !== state.diners.length) {
            resizeDiners(parsed.value);
            var result = calculateSplit(state);
            renderDinersList();
            renderItemsList(result);
            renderLedgerAndValidation(result);
          } else {
            recalculateAndUpdateLedger();
          }
        });
      }

      if (dom.dinersList) {
        dom.dinersList.addEventListener("input", function (e) {
          var target = e.target;
          var dinerId = target && target.getAttribute ? target.getAttribute("data-diner-name") : null;
          if (!dinerId) {
            return;
          }
          for (var i = 0; i < state.diners.length; i += 1) {
            if (state.diners[i].id === dinerId) {
              state.diners[i].name = target.value;
              break;
            }
          }
          updateItemAssigneeLabelsInPlace();
          recalculateAndUpdateLedger();
        });
      }

      function setRounding(nextRounding) {
        if (state.rounding === nextRounding) {
          return;
        }
        state.rounding = nextRounding;
        syncStaticControlsFromState();
        recalculateAndUpdateLedger();
      }

      if (dom.roundExact) {
        dom.roundExact.addEventListener("click", function () {
          setRounding("exact");
        });
      }
      if (dom.roundHalf) {
        dom.roundHalf.addEventListener("click", function () {
          setRounding("nearest_50");
        });
      }
      if (dom.roundUp) {
        dom.roundUp.addEventListener("click", function () {
          setRounding("up_100");
        });
      }

      for (var p = 0; p < dom.presetButtons.length; p += 1) {
        dom.presetButtons[p].addEventListener("click", function (e) {
          var key = e.currentTarget.getAttribute("data-preset");
          state = createPresetState(key);
          fullRender();
          setActionStatus("Loaded preset: " + resolveBillTitle(state) + ".", false);
        });
      }

      if (dom.btnReset) {
        dom.btnReset.addEventListener("click", function () {
          state = createPresetState("default");
          fullRender();
          setActionStatus("Reset to a blank check.", false);
        });
      }

      if (dom.btnSaveSplit) {
        dom.btnSaveSplit.addEventListener("click", function () {
          var result = calculateSplit(state);
          if (!result.valid || result.grandTotalCents <= 0) {
            setActionStatus("Enter a valid non-zero bill before saving.", true);
            return;
          }
          var entry = {
            id: "split-" + Date.now() + "-" + Math.floor(Math.random() * 10000),
            savedAt: new Date().toISOString(),
            title: resolveBillTitle(state),
            currency: state.currency,
            grandTotalCents: result.grandTotalCents,
            dinerCount: state.diners.length,
            state: cloneState(state)
          };
          var savedRes = saveSplitToStorage(getSafeLocalStorage(), entry);
          savedEntries = savedRes.entries;
          renderSavedList();
          if (savedRes.ok) {
            setActionStatus("Saved \"" + entry.title + "\" to local ledger.", false);
          } else {
            setActionStatus(savedRes.error || "Could not save split.", true);
          }
        });
      }

      if (dom.btnCopySummary) {
        dom.btnCopySummary.addEventListener("click", handleCopySummary);
      }

      if (dom.btnPrint) {
        dom.btnPrint.addEventListener("click", function () {
          if (typeof root.print === "function") {
            root.print();
          }
        });
      }

      if (dom.btnClearSaved) {
        dom.btnClearSaved.addEventListener("click", function () {
          var clearRes = clearSavedSplits(getSafeLocalStorage());
          savedEntries = clearRes.entries;
          renderSavedList();
          if (clearRes.ok) {
            setActionStatus("Cleared all saved splits.", false);
          } else {
            setActionStatus(clearRes.error || "Could not clear saved splits.", true);
          }
        });
      }

      if (dom.savedList) {
        dom.savedList.addEventListener("click", function (e) {
          var btn = e.target && e.target.closest ? e.target.closest("button") : null;
          if (!btn) {
            return;
          }
          var loadId = btn.getAttribute("data-load-saved");
          if (loadId) {
            for (var i = 0; i < savedEntries.length; i += 1) {
              if (savedEntries[i].id === loadId) {
                state = cloneState(savedEntries[i].state);
                fullRender();
                setActionStatus("Loaded \"" + resolveBillTitle(state) + "\".", false);
                break;
              }
            }
            return;
          }
          var deleteId = btn.getAttribute("data-delete-saved");
          if (deleteId) {
            var delRes = deleteSavedSplit(getSafeLocalStorage(), deleteId);
            savedEntries = delRes.entries;
            renderSavedList();
            if (delRes.ok) {
              setActionStatus("Deleted saved split.", false);
            } else {
              setActionStatus(delRes.error || "Could not delete saved split.", true);
            }
          }
        });
      }

      savedEntries = loadSavedSplits(getSafeLocalStorage());
      fullRender();
      renderSavedList();
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initApp);
    } else {
      initApp();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
