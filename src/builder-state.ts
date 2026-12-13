import { autoSetterHandler, createBuilderCopy } from "./auto-builder-core";
import { VISIBLE_VALUES, recordBuilder, recordedStateOf } from "./builder-registry";

/**
 * A validator as the builders store it: receives the collected values, returns `true` when
 * valid and `false` or an error message when not.
 * @internal
 */
export type StoredValidator<T> = (obj: Partial<T>) => boolean | string;

/**
 * What an object builder holds. Kept outside the builder, in `builder-registry.ts`, so that no
 * internal name exists on a builder at runtime and every name stays free for a setter.
 * @internal
 */
export interface BuilderState<T extends object> {
	/** The values set so far. Frozen at the top level and never handed out: every read copies it. */
	readonly data: Partial<T>;
	/** The runtime required fields; `undefined` until configured, which differs from an empty list. */
	readonly requiredFields: ReadonlySet<string> | undefined;
	/** The validators, in the order they were added. */
	readonly validators: ReadonlyArray<StoredValidator<T>>;
}

/*
 * Each builder's state is recorded in `builder-registry.ts`, keyed by the builder.
 *
 * The state cannot live on the builder itself. Ordinary fields and methods are found by the
 * setter proxy's `prop in target` check, so their names had to be reserved, and a property of
 * the user's type with such a name got a `Prop`-suffixed setter. JavaScript `#private` fields
 * are not an option either: they cannot be read through a `Proxy`, and every builder method
 * runs with the proxy as `this`.
 *
 * Only the proxy is registered: it is the builder callers hold, and every method, getter and
 * subclass field initializer runs with it as `this` (the runtime constructors return it).
 */

/**
 * Wraps a freshly made builder object in the setter proxy and records its state.
 *
 * The values set so far are also shown on the builder, under the symbol key
 * {@link VISIBLE_VALUES}. With no own enumerable property, every two builders of a class were
 * deep-equal to Vitest, Jest and `node:assert`, and `console.log(builder)` printed `{}`. The
 * object shown is the state's own, frozen at the top level so that a write through it fails
 * instead of changing the builder. Nothing writes into a builder's values in place: every
 * change makes a new object, so the freeze costs nothing.
 *
 * @param target - The builder object: a newly constructed one, or a copy for copy-on-write
 * @param state - Its state
 * @returns The proxy, which is the builder callers see
 * @internal
 */
export function registerBuilder<B extends object, S extends { readonly data: object }>(target: B, state: S): B {
	Object.defineProperty(target, VISIBLE_VALUES, { value: Object.freeze(state.data), enumerable: true });
	const proxy = new Proxy(target, autoSetterHandler) as B;
	recordBuilder(proxy, state);
	return proxy;
}

/**
 * The state of a builder.
 *
 * @throws {TypeError} When `builder` is not a builder: a builder method was detached from its
 * builder (`const { build } = builder; build()`) or called on another object.
 * @internal
 */
export function stateOf<S extends object>(builder: unknown): S {
	const state = recordedStateOf(builder);
	if (state === undefined) {
		throw new TypeError(
			"A builder method was called on something that is not a builder. Call it on the builder: builder.build(), not a detached build().",
		);
	}
	return state as S;
}

/**
 * Copy-on-write: a new builder of the same class with the same subclass fields and the given
 * state changes. No constructor runs, because users write `constructor(data?)`, which would
 * drop the required fields and validators; see {@link createBuilderCopy}.
 *
 * @param builder - The builder being forked
 * @param changes - The parts of the state that differ in the new builder
 * @returns The new builder
 * @internal
 */
export function forkBuilder<B extends object, S extends { readonly data: object }>(builder: B, changes: Partial<S>): B {
	return registerBuilder(createBuilderCopy(builder), { ...stateOf<S>(builder), ...changes });
}
