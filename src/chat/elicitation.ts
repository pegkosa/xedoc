import type { RequestId } from '../protocol/RequestId';
import type { McpServerElicitationRequestParams } from '../protocol/v2/McpServerElicitationRequestParams';
import type { JsonValue } from '../protocol/serde_json/JsonValue';
import type { ToolRequestUserInputParams } from '../protocol/v2/ToolRequestUserInputParams';
import type { ToolRequestUserInputResponse } from '../protocol/v2/ToolRequestUserInputResponse';

export interface ElicitationField {
  name: string; title: string; description?: string; type: 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'multi';
  required: boolean; options?: { value: string; label: string }[]; value?: JsonValue; sensitive?: boolean;
  min?: number; max?: number; format?: string;
}
export interface ElicitationCard {
  id: RequestId; threadId: string; turnId: string | null; server: string; message: string;
  fields: ElicitationField[]; url?: string; unsupported?: string;
  /** 0.8.0: Codex's own questions (request_user_input, used in Plan mode): pick one choice or write another answer. */
  questions?: CodexQuestion[];
}
export interface CodexQuestion { id: string; header: string; question: string; options: { label: string; description: string }[]; other: boolean; secret: boolean }
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

export function elicitationCard(id: RequestId, params: McpServerElicitationRequestParams): ElicitationCard {
  const card: ElicitationCard = { id, threadId: params.threadId, turnId: params.turnId, server: params.serverName, message: params.message, fields: [] };
  if (params.mode === 'url') { card.url = params.url; return card; }
  const schema: unknown = params.requestedSchema;
  if (!record(schema) || schema.type !== 'object' || !record(schema.properties) || Object.keys(schema.properties).length > 100) {
    card.unsupported = 'This server requested a form format that cannot be displayed. You can decline or cancel it.'; return card;
  }
  const required = strings(schema.required) ? schema.required : [];
  for (const [name, value] of Object.entries(schema.properties)) {
    if (!record(value)) { card.unsupported = 'A form field is unsupported.'; break; }
    const field: ElicitationField = { name, title: typeof value.title === 'string' ? value.title : name, description: typeof value.description === 'string' ? value.description : undefined, type: 'string', required: required.includes(name), sensitive: /password|secret|token|api.?key/i.test(name + ' ' + value.title) };
    const options = (source: Record<string, unknown>): ElicitationField['options'] => {
      if (strings(source.enum)) return source.enum.map((value, index) => ({ value, label: strings(source.enumNames) ? source.enumNames[index] ?? value : value }));
      const choices = source.oneOf ?? source.anyOf;
      if (Array.isArray(choices) && choices.every(choice => record(choice) && typeof choice.const === 'string')) return choices.map(choice => ({ value: String(choice.const), label: String(choice.title ?? choice.const) }));
      return undefined;
    };
    if (value.type === 'array' && record(value.items)) {
      field.type = 'multi'; field.options = options(value.items); field.min = value.minItems === undefined ? undefined : Number(value.minItems); field.max = value.maxItems === undefined ? undefined : Number(value.maxItems);
      if (!field.options) card.unsupported = 'This multi-select field is unsupported.';
    } else if (value.type === 'string') {
      field.options = options(value); field.type = field.options ? 'enum' : 'string';
      field.min = typeof value.minLength === 'number' ? value.minLength : undefined; field.max = typeof value.maxLength === 'number' ? value.maxLength : undefined;
      field.format = typeof value.format === 'string' ? value.format : undefined;
    } else if (value.type === 'number' || value.type === 'integer') {
      field.type = value.type; field.min = typeof value.minimum === 'number' ? value.minimum : undefined; field.max = typeof value.maximum === 'number' ? value.maximum : undefined;
    } else if (value.type === 'boolean') field.type = 'boolean';
    else card.unsupported = 'This server requested a nested or unsupported field.';
    if ('default' in value) field.value = value.default as JsonValue;
    card.fields.push(field);
  }
  return card;
}

export function validateElicitation(card: ElicitationCard, raw: unknown): JsonValue {
  if (card.url) return null;
  if (card.unsupported) throw new Error(card.unsupported);
  if (!record(raw)) throw new Error('Complete the requested fields.');
  const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
  for (const field of card.fields) {
    const value = raw[field.name];
    if (value === undefined || value === null || (value === '' && !field.required)) {
      if (field.required) throw new Error(`${field.title} is required.`); continue;
    }
    let valid = true;
    if (field.type === 'boolean') valid = typeof value === 'boolean';
    else if (field.type === 'number' || field.type === 'integer') valid = typeof value === 'number' && Number.isFinite(value) && (field.type !== 'integer' || Number.isInteger(value)) && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
    else if (field.type === 'multi') valid = strings(value) && value.every(item => field.options?.some(option => option.value === item)) && new Set(value).size === value.length && (field.min === undefined || value.length >= field.min) && (field.max === undefined || value.length <= field.max);
    else {
      valid = typeof value === 'string';
      if (valid && typeof value === 'string') {
        if (field.type === 'enum') valid = !!field.options?.some(option => option.value === value);
        else valid = (field.min === undefined || value.length >= field.min) && (field.max === undefined || value.length <= field.max) && (!field.required || value.length > 0);
        if (field.format === 'email') valid &&= /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
        if (field.format === 'date') valid &&= /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
        if (field.format === 'date-time') valid &&= Number.isFinite(Date.parse(value));
        if (field.format === 'uri') { try { new URL(value); } catch { valid = false; } }
      }
    }
    if (!valid) throw new Error(`Check ${field.title}; its value does not match the requested format or limits.`);
    result[field.name] = value as JsonValue;
  }
  return result;
}

/** 0.8.0: Codex asks the user questions with choices (item/tool/requestUserInput). Shown like a form card. */
export function questionCard(id: RequestId, params: ToolRequestUserInputParams): ElicitationCard {
  const questions = params.questions.slice(0, 20).map(question => ({ id: question.id, header: question.header, question: question.question,
    options: (question.options ?? []).map(option => ({ label: option.label, description: option.description })), other: question.isOther || !question.options?.length, secret: question.isSecret }));
  return { id, threadId: params.threadId, turnId: params.turnId, server: 'Codex', message: '', fields: [], questions };
}
/** The answer for Codex: the chosen label or the user's own text for each question. Skip sends no answers. */
export function questionAnswers(card: ElicitationCard, raw: unknown, skip = false): ToolRequestUserInputResponse {
  const answers: ToolRequestUserInputResponse['answers'] = {};
  if (skip) return { answers };
  if (!record(raw)) throw new Error('Choose an answer for each question.');
  for (const question of card.questions ?? []) {
    const value = typeof raw[question.id] === 'string' ? (raw[question.id] as string).trim() : '';
    if (!value) throw new Error(`Choose an answer for: ${question.header || question.question}`);
    if (!question.other && !question.options.some(option => option.label === value)) throw new Error(`Choose one of the offered answers for: ${question.header || question.question}`);
    answers[question.id] = { answers: [value] };
  }
  return { answers };
}
