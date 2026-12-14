import { describe, expect, expectTypeOf, it } from "vitest";

import { BuilderExtension } from "../../src/auto-builder-core";
import { AutoBuilderBase, CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { ClassAutoBuilderBase, CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import type { BuilderWith, BuilderWithProperty } from "../../src/index";

// A shared method in a base-builder function can call setProperty: for a symbol-keyed base
// property, or one named like a `Prop` setter, which have no generated setter.

const tenant = Symbol("tenant");

type Base = {
	[tenant]?: string;
	build?: string;
	id: string;
};

type Derived = Base & { name: string };

// oxlint-disable-next-line typescript/explicit-function-return-type -- the return type names the class declared inside; BuilderExtension is applied in the return statement
function Shared<TBuilder extends AutoBuilderBase<Base>>(Builder: TBuilder) {
	abstract class SharedBuilder extends Builder {
		forTenant(value: string): BuilderWith<this, typeof tenant> {
			return this.setProperty(tenant, value);
		}

		withBuildField(value: string): BuilderWith<this, "build"> {
			return this.setProperty("build", value);
		}

		withId(value: string): BuilderWith<this, "id"> {
			return this.setProperty("id", value);
		}
	}
	return SharedBuilder as BuilderExtension<TBuilder, SharedBuilder>;
}

class DerivedBuilder extends Shared(CeriosAutoBuilder<Derived>()) {
	static create(): DerivedBuilder {
		return new DerivedBuilder();
	}
}

abstract class Entity {
	id!: string;
	readonly createdBy: string = "system";
}

class Order extends Entity {
	total!: number;

	constructor(data?: Partial<Order>) {
		super();
		Object.assign(this, data);
	}
}

// oxlint-disable-next-line typescript/explicit-function-return-type -- the return type names the class declared inside; BuilderExtension is applied in the return statement
function EntityShared<TBuilder extends ClassAutoBuilderBase<Entity>>(Builder: TBuilder) {
	abstract class EntityBuilder extends Builder {
		withId(value: string): BuilderWith<this, "id"> {
			return this.setProperty("id", value);
		}

		withCreator(value: string): this {
			// @ts-expect-error - createdBy is readonly: setProperty takes the writable data properties
			return this.setProperty("createdBy", value);
		}
	}
	return EntityBuilder as BuilderExtension<TBuilder, EntityBuilder>;
}

class OrderBuilder extends EntityShared(CeriosClassAutoBuilder(Order)) {}

describe("setProperty in a base-builder function", () => {
	it("sets a base property without a generated setter, on an object builder", () => {
		const built = DerivedBuilder.create().forTenant("acme").withBuildField("b").withId("1").name("n").build();

		expect(built[tenant]).toBe("acme");
		expect(built.build).toBe("b");
		expect(built.id).toBe("1");
	});

	it("counts the property toward build(), like a generated setter", () => {
		expectTypeOf(DerivedBuilder.create().withId("1")).toExtend<BuilderWithProperty<DerivedBuilder, Base, "id">>();
	});

	it("sets a writable data property, on a class builder", () => {
		expect(new OrderBuilder().withId("o1").total(3).build().id).toBe("o1");
		expect("withCreator" in new OrderBuilder()).toBe(true);
	});
});
