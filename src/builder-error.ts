/**
 * The error thrown by every validating build variant.
 *
 * The message text is unchanged from when these were plain `Error`s, so existing
 * string-matching callers keep working. The structured fields are the reason this type
 * exists: they let callers branch on *what* failed without parsing the message.
 *
 * @example
 * ```typescript
 * try {
 *   builder.build();
 * } catch (error) {
 *   if (error instanceof CeriosBuilderError && error.missingFields.length > 0) {
 *     promptFor(error.missingFields);
 *   }
 * }
 * ```
 */
export class CeriosBuilderError extends Error {
	/** What kind of failure this is; see {@link CeriosBuilderErrorCode}. */
	readonly code: CeriosBuilderErrorCode;

	/** Required field paths that were not set. Empty when a validator failed instead. */
	readonly missingFields: ReadonlyArray<string>;

	/** Messages from failed validators. Empty when required fields were missing instead. */
	readonly validationErrors: ReadonlyArray<string>;

	/** The error that led to this one, such as the error a validator threw. Absent when there is none. */
	readonly cause?: unknown;

	/**
	 * @param message - The error message
	 * @param missingFields - Required field paths that were not set
	 * @param validationErrors - Messages from failed validators
	 * @param options - The code (by default `"MISSING_REQUIRED_FIELDS"` when fields are missing,
	 * otherwise `"VALIDATION_FAILED"`) and the cause
	 */
	constructor(
		message: string,
		missingFields: ReadonlyArray<string>,
		validationErrors: ReadonlyArray<string>,
		options: CeriosBuilderErrorOptions = {},
	) {
		super(message);
		this.name = "CeriosBuilderError";
		this.code = options.code ?? (missingFields.length > 0 ? "MISSING_REQUIRED_FIELDS" : "VALIDATION_FAILED");
		this.missingFields = missingFields;
		this.validationErrors = validationErrors;
		if ("cause" in options) {
			this.cause = options.cause;
		}
		// Required for `instanceof` to work when the package is compiled down to ES5.
		Object.setPrototypeOf(this, CeriosBuilderError.prototype);
	}
}

/**
 * The kinds of failure a {@link CeriosBuilderError} reports, as its `code`:
 *
 * - `"MISSING_REQUIRED_FIELDS"`: a configured required field is not set (`missingFields` lists them).
 * - `"VALIDATION_FAILED"`: a validator did not return `true` (`validationErrors` lists the messages).
 * - `"INVALID_OPTIONS"`: the builder was given options it does not accept.
 * - `"UNSAFE_PROPERTY_KEY"`: a key such as `__proto__`, which would change the object's prototype.
 * - `"READ_ONLY_ACCESSOR"`: a value was set for a class's getter-only accessor.
 * - `"REQUIRED_FIELDS_NOT_CONFIGURED"`: `clearOptionalProperties()` was called on a builder without
 *   configured required fields, so it cannot tell which properties to keep.
 * - `"BUILDER_SERIALIZED"`: a builder was passed to `JSON.stringify`, which usually means a
 *   `.build()` is missing.
 */
export type CeriosBuilderErrorCode =
	| "MISSING_REQUIRED_FIELDS"
	| "VALIDATION_FAILED"
	| "INVALID_OPTIONS"
	| "UNSAFE_PROPERTY_KEY"
	| "READ_ONLY_ACCESSOR"
	| "REQUIRED_FIELDS_NOT_CONFIGURED"
	| "BUILDER_SERIALIZED";

/**
 * The optional fourth argument of the {@link CeriosBuilderError} constructor.
 */
export interface CeriosBuilderErrorOptions {
	/** The kind of failure. */
	code?: CeriosBuilderErrorCode;
	/** The error that led to this one. */
	cause?: unknown;
}

/**
 * Describes a validator for error messages: its index, plus its name when it has one.
 * Arrow functions assigned to a `const` are named; truly anonymous ones are not.
 */
function describeValidator(validator: unknown, index: number): string {
	const name = (validator as { name?: string }).name;
	return name ? `Validator #${index} (${name})` : `Validator #${index}`;
}

/**
 * The result of running the validators.
 * @internal
 */
export interface ValidatorFailures {
	/** One message per failing validator, in validator order. */
	readonly messages: string[];
	/** Whether any validator failed by returning `false`, i.e. without an explanation. */
	readonly anyReturnedFalse: boolean;
	/** What the first validator that threw, threw; absent when none threw. */
	readonly firstThrown?: { readonly error: unknown };
}

/**
 * Throws the error for required fields that are not set, or for failing validators.
 *
 * Shared by both base builders, which previously each built these messages themselves.
 *
 * The message text starts exactly as it always did, so callers matching on it keep working;
 * only a plain-language hint is appended. `missingFields` and `validationErrors` are unchanged.
 *
 * @param methodName - The build variant being run, named in the message
 * @param missing - Required field paths that are not set
 * @param validation - The validator results; only consulted when nothing is missing
 * @throws {CeriosBuilderError} If anything is missing or any validator failed
 * @internal
 */
export function throwIfInvalid(
	methodName: string,
	missing: ReadonlyArray<string>,
	validation: () => ValidatorFailures,
	missingCause?: { readonly error: unknown },
): void {
	if (missing.length > 0) {
		throw new CeriosBuilderError(
			`Missing required fields: ${missing.join(", ")}. Please set these fields before calling ${methodName}. ` +
				"If an incomplete object is intended (e.g. a negative test), use buildUnsafe() or buildPartial().",
			missing,
			[],
			missingCause === undefined ? {} : { cause: missingCause.error },
		);
	}

	const { messages, anyReturnedFalse, firstThrown } = validation();
	if (messages.length > 0) {
		const tip = anyReturnedFalse
			? ". Tip: return an error message string instead of false to explain what is wrong."
			: "";
		throw new CeriosBuilderError(
			`Validation failed: ${messages.join("; ")}${tip}`,
			[],
			messages,
			firstThrown === undefined
				? { code: "VALIDATION_FAILED" }
				: { code: "VALIDATION_FAILED", cause: firstThrown.error },
		);
	}
}

/**
 * Runs every validator and collects the failures.
 *
 * Shared by both base builders, which previously held byte-identical private copies.
 *
 * Two behaviours differ from those copies, both of which were silent failures:
 * - A validator returning `false` used to push the bare string `"Validation failed"`, so
 *   three failing validators produced `"Validation failed: Validation failed; Validation
 *   failed; Validation failed"` and you could not tell which one failed. It now names the
 *   validator.
 * - A validator returning anything other than `true`, `false`, or a non-empty string - most
 *   easily `undefined`, from a function that forgot to return - used to count as a *pass*.
 *   It is now an error, because silently accepting invalid data is the worse outcome.
 *
 * A validator that throws counts as failing too, named with what it threw, and the other
 * validators still run. The first error thrown becomes the cause of the build error.
 *
 * @param validators - The validators to run
 * @param actual - The current builder state to validate
 * @returns One message per failure, in validator order, and whether any returned `false`
 * @internal
 */
export function runValidatorsAgainst<T>(
	validators: ReadonlyArray<(obj: Partial<T>) => boolean | string>,
	actual: Partial<T>,
	skip?: (validator: (obj: Partial<T>) => boolean | string) => boolean,
): ValidatorFailures {
	const errors: string[] = [];
	let anyReturnedFalse = false;
	let firstThrown: { error: unknown } | undefined;

	for (const [index, validator] of validators.entries()) {
		// Skipped rather than filtered out beforehand, so the number in a failure message
		// stays the validator's position among all the validators that were added.
		if (skip?.(validator)) {
			continue;
		}
		let result: unknown;
		try {
			result = validator(actual);
		} catch (error) {
			firstThrown ??= { error };
			errors.push(`${describeValidator(validator, index)} threw: ${describeThrown(error)}`);
			continue;
		}

		if (result === true) {
			continue;
		}
		if (result === false) {
			anyReturnedFalse = true;
			errors.push(`${describeValidator(validator, index)} returned false`);
			continue;
		}
		if (typeof result === "string" && result.length > 0) {
			errors.push(result);
			continue;
		}
		errors.push(
			`${describeValidator(validator, index)} returned ${result === "" ? "an empty string" : String(result)}; ` +
				"expected true, false, or a non-empty error message",
		);
	}

	return firstThrown === undefined
		? { messages: errors, anyReturnedFalse }
		: { messages: errors, anyReturnedFalse, firstThrown };
}

/**
 * The text a thrown value is named by in a validation message: an error's message, or the
 * value itself.
 * @internal
 */
function describeThrown(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
