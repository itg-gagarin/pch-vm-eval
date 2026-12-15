// Flag rules (F-11; REQ-023, SPEC 3.10): the condition types, their checks, and a preview.
// Shared by the API and the Settings screen (no server-only imports at the top level).
//
// Interim choices (docs/DECISIONS.md, 15 Dec 2026; condition types to confirm in WOZ S2):
//   * What a rule flags follows from its condition type (CONDITION_TARGET), so a rule can never
//     say "flag suppliers" with an item condition.
//   * Listed codes are ITG master-data codes (SAP CardCode, ItemCode, vendor-group code), stored as
//     text so a rule still reads the same after a re-upload. Codes not loaded yet are allowed, with
//     a warning, because master data can arrive after the rule is written.
//   * The listed types can be previewed now. The others need run results (slices 4 to 7), so they
//     are checked when a run is made.

export const CONDITION_TYPES = [
  "listed_suppliers", "listed_items", "listed_vendor_groups", "price_change_over", "metric_below", "sap_return_no_ncf",
] as const;
export type ConditionType = (typeof CONDITION_TYPES)[number];
export type FlagTarget = "supplier" | "item" | "vendor_group" | "po_line";
export type FlagAction = "mark" | "hold_from_scoring";

export const CONDITION_LABELS: Record<ConditionType, string> = {
  listed_suppliers: "Listed suppliers",
  listed_items: "Listed items",
  listed_vendor_groups: "Listed vendor groups",
  price_change_over: "Price change over x%",
  metric_below: "Delivery or Quality below x",
  sap_return_no_ncf: "SAP return with no NCF",
};

export const CONDITION_TARGET: Record<ConditionType, FlagTarget> = {
  listed_suppliers: "supplier",
  listed_items: "item",
  listed_vendor_groups: "vendor_group",
  price_change_over: "po_line",
  metric_below: "supplier",
  sap_return_no_ncf: "po_line",
};

export const TARGET_LABELS: Record<FlagTarget, string> = {
  supplier: "Supplier", item: "Item", vendor_group: "Vendor group", po_line: "PO line",
};

export const ACTION_LABELS: Record<FlagAction, string> = {
  mark: "Only mark",
  hold_from_scoring: "Mark and hold from scoring until reviewed",
};

export type Condition =
  | { type: "listed_suppliers"; codes: string[] }
  | { type: "listed_items"; codes: string[] }
  | { type: "listed_vendor_groups"; codes: string[] }
  | { type: "price_change_over"; pct: number }
  | { type: "metric_below"; metric: "delivery" | "quality"; below: number }
  | { type: "sap_return_no_ncf" };

export const LISTED_TYPES = ["listed_suppliers", "listed_items", "listed_vendor_groups"] as const;
export function isListed(type: ConditionType): type is (typeof LISTED_TYPES)[number] {
  return (LISTED_TYPES as readonly string[]).includes(type);
}

/** The rule added to every new period (OPEN-5, agreed). */
export const DEFAULT_FLAG_RULE = {
  name: "SAP return with no NCF",
  condition: { type: "sap_return_no_ncf" } as Condition,
  action: "mark" as FlagAction,
};

export interface FlagRuleInput {
  name: string;
  condition: Condition;
  action: FlagAction;
  active: boolean;
}

const MAX_CODES = 500;

/** Checks a rule from the screen. Returns the cleaned rule, or the first problem as a message. */
export function checkFlagRule(input: Record<string, unknown>): { rule?: FlagRuleInput; problem?: string } {
  const name = String(input.name ?? "").trim();
  if (!name) return { problem: "Give the rule a name." };
  if (name.length > 120) return { problem: "Keep the name under 120 characters." };
  const action = input.action;
  if (action !== "mark" && action !== "hold_from_scoring") return { problem: "Choose what the rule does: only mark, or mark and hold from scoring." };
  const active = input.active === undefined ? true : input.active;
  if (typeof active !== "boolean") return { problem: "Active must be on or off." };

  const c = (input.condition ?? {}) as Record<string, unknown>;
  const type = c.type;
  if (typeof type !== "string" || !(CONDITION_TYPES as readonly string[]).includes(type)) {
    return { problem: "Choose a condition type." };
  }
  let condition: Condition;
  switch (type as ConditionType) {
    case "listed_suppliers":
    case "listed_items":
    case "listed_vendor_groups": {
      const raw = Array.isArray(c.codes) ? c.codes : typeof c.codes === "string" ? c.codes.split(/[\s,;]+/) : [];
      const codes = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
      if (codes.length === 0) return { problem: "List at least one code." };
      if (codes.length > MAX_CODES) return { problem: `List at most ${MAX_CODES} codes in one rule.` };
      if (codes.some((x) => x.length > 50)) return { problem: "A code is longer than 50 characters. Check the list." };
      condition = { type: type as "listed_suppliers", codes };
      break;
    }
    case "price_change_over": {
      const pct = c.pct;
      if (typeof pct !== "number" || !Number.isFinite(pct) || pct <= 0 || pct > 1000) return { problem: "Enter the price change % (above 0, at most 1000)." };
      condition = { type: "price_change_over", pct };
      break;
    }
    case "metric_below": {
      if (c.metric !== "delivery" && c.metric !== "quality") return { problem: "Choose Delivery or Quality." };
      const below = c.below;
      if (typeof below !== "number" || !Number.isFinite(below) || below <= 0 || below > 100) return { problem: "Enter the score limit (above 0, at most 100)." };
      condition = { type: "metric_below", metric: c.metric, below };
      break;
    }
    default:
      condition = { type: "sap_return_no_ncf" };
  }
  return { rule: { name, condition, action, active } };
}

/** One line describing a condition, for lists and the audit trail. */
export function describeCondition(c: Condition): string {
  switch (c.type) {
    case "listed_suppliers": return `Suppliers: ${c.codes.join(", ")}`;
    case "listed_items": return `Items: ${c.codes.join(", ")}`;
    case "listed_vendor_groups": return `Vendor groups: ${c.codes.join(", ")}`;
    case "price_change_over": return `Price change over ${c.pct}%`;
    case "metric_below": return `${c.metric === "delivery" ? "Delivery" : "Quality"} below ${c.below}`;
    case "sap_return_no_ncf": return "SAP return with no NCF";
  }
}
