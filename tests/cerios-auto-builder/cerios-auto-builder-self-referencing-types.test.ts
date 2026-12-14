import { describe, expect, it } from "vitest";

import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { Path } from "../../src/cerios-builder";

// A type that refers to itself. `Path<T>` used to follow `parent` without end, so declaring
// the builder class below failed with TS2589 before a single setter was called.
interface Category {
	name: string;
	parent?: Category;
	children: Category[];
}

class CategoryBuilder extends CeriosAutoBuilder<Category>() {
	constructor(data?: Partial<Category>) {
		super(data, { requiredFields: ["name"] });
	}

	static create(): CategoryBuilder {
		return new CategoryBuilder();
	}
}

// A required self-reference that is nullable rather than optional.
interface Employee {
	name: string;
	manager: Employee | null;
	reports: Employee[];
}

class EmployeeBuilder extends CeriosAutoBuilder<Employee>() {
	static create(): EmployeeBuilder {
		return new EmployeeBuilder();
	}
}

// Two types that refer to each other.
interface Author {
	name: string;
	latest?: Book;
}

interface Book {
	title: string;
	author: Author;
}

class BookBuilder extends CeriosAutoBuilder<Book>() {
	static create(): BookBuilder {
		return new BookBuilder();
	}
}

// Built-in values and a callback next to ordinary nested data.
interface Appointment {
	title: string;
	at: Date;
	attendees: Map<string, string>;
	tags: Set<string>;
	onChange: (title: string) => void;
	location: { room: { name: string; floor: number } };
}

class AppointmentBuilder extends CeriosAutoBuilder<Appointment>() {
	static create(): AppointmentBuilder {
		return new AppointmentBuilder();
	}
}

/** Compiles only when Actual and Expected are the same type. */
function expectSameType<Expected>() {
	return <Actual>(
		_value: [Actual] extends [Expected] ? ([Expected] extends [Actual] ? Actual : never) : never,
	): void => {};
}

describe("CeriosAutoBuilder - self-referencing types", () => {
	it("builds a type that refers to itself", () => {
		const root = CategoryBuilder.create().name("Root").children([]).build();
		const child = CategoryBuilder.create().name("Child").parent(root).children([]).build();

		expect(child).toEqual({ name: "Child", parent: { name: "Root", children: [] }, children: [] });
	});

	it("still checks the required properties of a self-referencing type at compile time", () => {
		const incomplete = CategoryBuilder.create().name("Root");

		// @ts-expect-error - `children` is required and not set
		expect(() => incomplete.build()).not.toThrow();
	});

	it("builds a type whose self-reference is required and nullable", () => {
		const boss = EmployeeBuilder.create().name("Boss").manager(null).reports([]).build();
		const report = EmployeeBuilder.create().name("Report").manager(boss).reports([]).build();

		expect(report.manager?.name).toBe("Boss");
	});

	it("builds two types that refer to each other", () => {
		const book = BookBuilder.create().title("Dune").author({ name: "Frank" }).build();

		expect(book).toEqual({ title: "Dune", author: { name: "Frank" } });
	});

	it("validates the required fields of a self-referencing type at runtime", () => {
		expect(() => CategoryBuilder.create().children([]).buildWithoutCompileTimeValidation()).toThrow(
			"Missing required fields: name",
		);
	});
});

describe("Path - where a path stops", () => {
	it("stops at the first repeat of a self-referencing type", () => {
		const paths: Path<Category>[] = ["name", "parent", "children"];
		expectSameType<"name" | "parent" | "children">()(paths[0]);

		// @ts-expect-error - a path does not go back into a type it already passed through
		const repeated: Path<Category> = "parent.name";

		expect([...paths, repeated]).toHaveLength(4);
	});

	it("follows two types that refer to each other until one repeats", () => {
		const paths: Path<Book>[] = ["title", "author", "author.name", "author.latest"];
		expectSameType<"title" | "author" | "author.name" | "author.latest">()(paths[0]);

		// @ts-expect-error - `latest` is a Book again, which the path already passed through
		const repeated: Path<Book> = "author.latest.title";

		expect([...paths, repeated]).toHaveLength(5);
	});

	it("stops at built-in values and functions, and still follows plain nested objects", () => {
		const paths: Path<Appointment>[] = [
			"title",
			"at",
			"attendees",
			"tags",
			"onChange",
			"location",
			"location.room",
			"location.room.name",
			"location.room.floor",
		];
		expectSameType<
			| "title"
			| "at"
			| "attendees"
			| "tags"
			| "onChange"
			| "location"
			| "location.room"
			| "location.room.name"
			| "location.room.floor"
		>()(paths[0]);

		expect(paths).toHaveLength(9);
	});

	it("rejects a path into a member of a built-in value", () => {
		const builder = AppointmentBuilder.create();

		// @ts-expect-error - `getTime` is a method of Date, not a field of the appointment
		const intoDate = builder.setRequiredFields(["at.getTime"]);
		// @ts-expect-error - `size` is a member of Map, not a field of the appointment
		const intoMap = builder.setRequiredFields(["attendees.size"]);
		// @ts-expect-error - `length` is a member of the function, not a field of the appointment
		const intoFunction = builder.setRequiredFields(["onChange.length"]);

		expect([intoDate, intoMap, intoFunction]).toHaveLength(3);
	});

	it("accepts a nested path next to built-in values", () => {
		const builder = AppointmentBuilder.create()
			.setRequiredFields(["at", "location.room.name"])
			.at(new Date(0))
			.location({ room: { name: "Blue", floor: 2 } });

		expect(() => builder.buildWithoutCompileTimeValidation()).not.toThrow();
	});
});
