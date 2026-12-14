/**
 * openFDA's food enforcement endpoint returns one row per recalled *product*
 * (`recall_number`); a single recall event (`event_id`) with ten SKUs is ten rows.
 * The sync keys records by event, so rows are merged per event here before they
 * become source records. Otherwise only the first row's products and lot codes
 * reach the draft and duplicate detection, and the remaining rows are drafted again.
 */

import { CLASSIFICATIONS } from '../src/schema.ts';
import { classificationFromRaw } from './dedupe.ts';

export type OpenfdaItem = {
  readonly event_id?: string;
  readonly report_date?: string;
  readonly recall_initiation_date?: string;
  readonly recalling_firm?: string;
  readonly product_description?: string;
  readonly reason_for_recall?: string;
  readonly distribution_pattern?: string;
  readonly classification?: string;
  readonly code_info?: string;
  readonly more_code_info?: string;
  readonly product_quantity?: string;
};

function present(values: readonly (string | undefined)[]): string[] {
  return values.map((v) => v?.trim() ?? '').filter((v) => v !== '');
}

/** Distinct non-empty values in first-seen order, joined; undefined when there are none. */
function joinDistinct(values: readonly (string | undefined)[], sep: string): string | undefined {
  return [...new Set(present(values))].join(sep) || undefined;
}

/** Earliest of the given dates (openFDA's YYYYMMDD sorts lexically). */
function earliest(values: readonly (string | undefined)[]): string | undefined {
  return present(values).toSorted()[0];
}

/**
 * FDA classifies each product row separately, so an event's rows can differ; the
 * event takes the most severe. Unrecognised values ("Not Yet Classified") rank last.
 */
function mostSevere(values: readonly (string | undefined)[]): string | undefined {
  const rank = (raw: string): number => {
    const c = classificationFromRaw(raw);
    return c ? CLASSIFICATIONS.indexOf(c) : CLASSIFICATIONS.length;
  };
  return present(values).toSorted((a, b) => rank(a) - rank(b))[0];
}

/**
 * One product line per row, carrying that row's own codes and quantity so the
 * drafter can attach each lot code to the right product.
 */
function productLine(row: OpenfdaItem): string | undefined {
  const codes = joinDistinct([row.code_info, row.more_code_info], '; ');
  const quantity = present([row.product_quantity])[0];
  return joinDistinct(
    [row.product_description, codes && `codes: ${codes}`, quantity && `quantity: ${quantity}`],
    ' | ',
  );
}

function mergeRows(rows: readonly OpenfdaItem[]): OpenfdaItem {
  if (rows.length === 1) return rows[0];
  const all = <K extends keyof OpenfdaItem>(k: K) => rows.map((r) => r[k]);
  return {
    event_id: rows[0].event_id,
    report_date: earliest(all('report_date')),
    recall_initiation_date: earliest(all('recall_initiation_date')),
    recalling_firm: present(all('recalling_firm'))[0],
    product_description: joinDistinct(rows.map(productLine), '\n'),
    reason_for_recall: joinDistinct(all('reason_for_recall'), '; '),
    distribution_pattern: joinDistinct(all('distribution_pattern'), '; '),
    classification: mostSevere(all('classification')),
    // Every code, for duplicate detection; productLine pairs them with products.
    code_info: joinDistinct(all('code_info'), '; '),
    more_code_info: joinDistinct(all('more_code_info'), '; '),
    // Not deduplicated: equal quantities of different products are separate amounts.
    product_quantity: present(all('product_quantity')).join('; ') || undefined,
  };
}

/**
 * Collapse rows that share an `event_id` into one item per event, in first-seen
 * order. Rows without an event id cannot be grouped and pass through unchanged.
 */
export function mergeOpenfdaEvents(items: readonly OpenfdaItem[]): OpenfdaItem[] {
  const groups = Map.groupBy(items, (item, i) => item.event_id || `\0row:${i}`);
  return [...groups.values()].map(mergeRows);
}
