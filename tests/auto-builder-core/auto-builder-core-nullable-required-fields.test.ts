import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// `middleName` is required and `null` is a valid value for it. The record form used to force
// it into the list, and a listed field counts `null` as missing - so this type could not be
// built with the record form at all.
type Person = {
	id: string;
	middleName: string | null;
	nickname?: string;
};

class PersonBuilder extends CeriosAutoBuilder<Person>() {
	constructor(data?: Partial<Person>) {
		super(data, { requiredFields: { id: true } });
	}

	static create(): PersonBuilder {
		return new PersonBuilder();
	}
}

class StrictPersonBuilder extends CeriosAutoBuilder<Person>() {
	constructor(data?: Partial<Person>) {
		super(data, { requiredFields: { id: true, middleName: true } });
	}

	static create(): StrictPersonBuilder {
		return new StrictPersonBuilder();
	}
}

class Contact {
	id!: string;
	phone!: string | null;

	constructor(data?: Partial<Contact>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class ContactBuilder extends CeriosClassAutoBuilder(Contact) {
	constructor(data?: Partial<Contact>) {
		super(data, { requiredFields: { id: true } });
	}

	static create(): ContactBuilder {
		return new ContactBuilder();
	}
}

describe("required-fields record - a required property that allows null", () => {
	it("may be left out of the record, and is then built with null", () => {
		const person = PersonBuilder.create().id("1").middleName(null).build();

		expect(person).toEqual({ id: "1", middleName: null });
	});

	it("is still demanded by the compile-time check", () => {
		const incomplete = PersonBuilder.create().id("1");

		// @ts-expect-error - `middleName` is required by the type and not set
		expect(() => incomplete.build()).not.toThrow();
	});

	it("may still be listed, which rejects null at runtime", () => {
		const builder = StrictPersonBuilder.create().id("1");

		expect(() => builder.middleName(null).build()).toThrow("Missing required fields: middleName.");
		expect(builder.middleName("Maria").build()).toEqual({ id: "1", middleName: "Maria" });
	});

	it("works the same through setRequiredFields()", () => {
		const builder = new (class extends CeriosAutoBuilder<Person>() {})().id("1").middleName(null);

		expect(() => builder.setRequiredFields({ id: true }).build()).not.toThrow();
		expect(() => builder.setRequiredFields({ id: true, middleName: true }).build()).toThrow(
			"Missing required fields: middleName.",
		);
	});

	it("still requires every other required property in the record", () => {
		const builder = new (class extends CeriosAutoBuilder<Person>() {})();

		// @ts-expect-error - `id` does not allow null, so it must be listed
		const missingId = builder.setRequiredFields({ middleName: true });
		// @ts-expect-error - `nickname` is optional, so it cannot be listed
		const withOptional = builder.setRequiredFields({ id: true, nickname: true });

		expect([missingId, withOptional]).toHaveLength(2);
	});

	it("works the same on a class builder", () => {
		const contact = ContactBuilder.create().id("1").phone(null).build();

		expect(contact).toBeInstanceOf(Contact);
		expect(contact.phone).toBeNull();
	});
});

describe("RequiredFieldsRecord - a key listed with undefined", () => {
	type Contact = { id: string; middleName: string | null };

	class ContactBuilder extends CeriosAutoBuilder<Contact>() {
		constructor(strict: boolean) {
			super({}, { requiredFields: { id: true, middleName: strict ? true : undefined } });
		}
	}

	it("is not a required field", () => {
		const contact = new ContactBuilder(false).id("1").middleName(null).build();

		expect(contact).toEqual({ id: "1", middleName: null });
	});

	it("is a required field when the value is true", () => {
		expect(() => new ContactBuilder(true).id("1").middleName(null).build()).toThrow(
			"Missing required fields: middleName",
		);
	});

	it("is not a required field after setRequiredFields() either", () => {
		const builder = new ContactBuilder(true).setRequiredFields({ id: true, middleName: undefined });

		expect(builder.id("1").middleName(null).build().middleName).toBeNull();
	});
});
