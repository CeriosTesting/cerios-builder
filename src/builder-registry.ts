/**
 * Which objects are builders, and the key under which a builder shows its values.
 *
 * A module of its own, without imports, so that the copy code in `auto-builder-core.ts` can
 * recognise a builder without importing `builder-state.ts`, which imports it.
 * @internal
 */

/**
 * The key of the property through which a builder shows the values set so far: to deep
 * equality (`toEqual`, `assert.deepStrictEqual`), to test matchers and to `console.log`.
 *
 * A symbol, so the name stays free for a setter and `Object.keys(builder)` stays empty. Its
 * description is what `console.log(builder)` prints as the property name.
 * @internal
 */
export const VISIBLE_VALUES: unique symbol = Symbol("values set so far");

/**
 * Each builder's state, keyed by the builder (the proxy callers hold). See `builder-state.ts`
 * for why the state is kept here and not on the builder.
 * @internal
 */
const BUILDER_STATES = new WeakMap<object, object>();

/**
 * Records a builder and its state.
 * @internal
 */
export function recordBuilder(builder: object, state: object): void {
	BUILDER_STATES.set(builder, state);
}

/**
 * The state recorded for a builder, or `undefined` when the value is not a builder.
 * @internal
 */
export function recordedStateOf(value: unknown): object | undefined {
	return typeof value === "object" && value !== null ? BUILDER_STATES.get(value) : undefined;
}

/**
 * Whether the value is a builder.
 * @internal
 */
export function isBuilder(value: unknown): boolean {
	return recordedStateOf(value) !== undefined;
}
