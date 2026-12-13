import { describe, expect, it } from "vitest";

import { findMissingRequiredFields, pickRequiredRoots } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

// A property whose own name contains a dot. The runtime check used to split every required
// field on "." and look for a nested `odata` object, so this field was always "missing".
type Entity = {
	"odata.type": string;
	id: string;
	note?: string;
	address?: { city: string };
};

class EntityBuilder extends CeriosAutoBuilder<Entity>() {
	constructor(data?: Partial<Entity>) {
		super(data, { requiredFields: { "odata.type": true, id: true } });
	}

	static create(): EntityBuilder {
		return new EntityBuilder();
	}
}

class Row {
	"odata.type"!: string;
	id!: string;
	note?: string;

	constructor(data?: Partial<Row>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class RowBuilder extends CeriosClassAutoBuilder(Row) {
	constructor(data?: Partial<Row>) {
		super(data, { requiredFields: ["odata.type", "id"] });
	}

	static create(): RowBuilder {
		return new RowBuilder();
	}
}

describe("required fields - a property name containing a dot", () => {
	it("builds when the dotted property is set", () => {
		const entity = EntityBuilder.create()["odata.type"]("#Entity").id("1").build();

		expect(entity).toEqual({ "odata.type": "#Entity", id: "1" });
	});

	it("reports the dotted property as missing when it is not set", () => {
		expect(() => EntityBuilder.create().id("1").buildWithoutCompileTimeValidation()).toThrow(
			"Missing required fields: odata.type.",
		);
	});

	it("accepts the dotted property through setRequiredFields in both forms", () => {
		const builder = new (class extends CeriosAutoBuilder<Entity>() {})()["odata.type"]("#Entity").id("1");

		expect(() => builder.setRequiredFields(["odata.type"]).build()).not.toThrow();
		expect(() => builder.setRequiredFields({ "odata.type": true, id: true }).build()).not.toThrow();
	});

	it("keeps the dotted property when optional properties are cleared", () => {
		const builder = EntityBuilder.create()["odata.type"]("#Entity").id("1").note("n").clearOptionalProperties();

		expect(builder.buildPartial()).toEqual({ "odata.type": "#Entity", id: "1" });
	});

	it("still treats a dot as a nested path when no property has that full name", () => {
		const builder = EntityBuilder.create().setRequiredFields(["address.city"])["odata.type"]("#Entity").id("1");

		expect(() => builder.buildWithoutCompileTimeValidation()).toThrow("Missing required fields: address.city.");
		expect(() => builder.address({ city: "Utrecht" }).build()).not.toThrow();
	});

	it("works the same on a class builder", () => {
		const row = RowBuilder.create()["odata.type"]("#Row").id("1").note("n");

		expect(row.build()).toBeInstanceOf(Row);
		expect(row.build()["odata.type"]).toBe("#Row");
		expect(row.clearOptionalProperties().buildPartial()).toEqual({ "odata.type": "#Row", id: "1" });
		expect(() => RowBuilder.create().id("1").buildWithoutCompileTimeValidation()).toThrow(
			"Missing required fields: odata.type.",
		);
	});
});

describe("findMissingRequiredFields", () => {
	it("prefers a property with the full name over a nested path", () => {
		const state = { "a.b": "literal", a: {} };

		expect(findMissingRequiredFields(state, ["a.b"])).toEqual([]);
	});

	it("falls back to the nested path", () => {
		expect(findMissingRequiredFields({ a: { b: 1 } }, ["a.b"])).toEqual([]);
		expect(findMissingRequiredFields({ a: {} }, ["a.b"])).toEqual(["a.b"]);
		expect(findMissingRequiredFields({}, ["a.b"])).toEqual(["a.b"]);
	});

	it("counts null and undefined as not set, at the leaf and along the way", () => {
		const state = { direct: null, parent: { leaf: undefined }, gone: null };

		expect(findMissingRequiredFields(state, ["direct", "parent.leaf", "gone.leaf"])).toEqual([
			"direct",
			"parent.leaf",
			"gone.leaf",
		]);
	});

	it("reports a path that runs through a primitive as not set", () => {
		expect(findMissingRequiredFields({ name: "x" }, ["name.first"])).toEqual(["name.first"]);
	});

	it("keeps falsy values that are set", () => {
		expect(findMissingRequiredFields({ count: 0, label: "", done: false }, ["count", "label", "done"])).toEqual([]);
	});

	it("reports each path once, in the order given", () => {
		expect(findMissingRequiredFields({}, ["b", "a", "b"])).toEqual(["b", "a"]);
	});
});

describe("pickRequiredRoots - a property name containing a dot", () => {
	it("keeps the property under its full name", () => {
		const state = { "odata.type": "#Entity", odata: "unrelated", note: "n" };

		expect(pickRequiredRoots(state, new Set(["odata.type"]))).toEqual({ "odata.type": "#Entity" });
	});

	it("keeps the root object of a nested path", () => {
		const state = { address: { city: "Utrecht" }, note: "n" };

		expect(pickRequiredRoots(state, new Set(["address.city"]))).toEqual({ address: { city: "Utrecht" } });
	});
});
