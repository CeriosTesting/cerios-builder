import { describe, expect, it } from "vitest";

import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";
import { ClassPath } from "../../src/cerios-class-builder";

// A class that refers to itself. `ClassPath<T>` used to follow `parent` without end, so
// declaring the builder class below failed with TS2589 before a single setter was called.
class TreeNode {
	value!: number;
	parent?: TreeNode;
	children: TreeNode[] = [];

	constructor(data?: Partial<TreeNode>) {
		if (data) {
			Object.assign(this, data);
		}
	}

	depth(): number {
		return this.parent ? this.parent.depth() + 1 : 0;
	}
}

class TreeNodeBuilder extends CeriosClassAutoBuilder(TreeNode) {
	constructor(data?: Partial<TreeNode>) {
		super(data, { requiredFields: ["value"] });
	}

	static create(): TreeNodeBuilder {
		return new TreeNodeBuilder();
	}
}

// Built-in values next to an ordinary nested class.
class Room {
	name!: string;
	floor!: number;
}

class Meeting {
	title!: string;
	at!: Date;
	attendees!: Map<string, string>;
	room!: Room;

	constructor(data?: Partial<Meeting>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class MeetingBuilder extends CeriosClassAutoBuilder(Meeting) {
	static create(): MeetingBuilder {
		return new MeetingBuilder();
	}
}

/** Compiles only when Actual and Expected are the same type. */
function expectSameType<Expected>() {
	return <Actual>(
		_value: [Actual] extends [Expected] ? ([Expected] extends [Actual] ? Actual : never) : never,
	): void => {};
}

describe("CeriosClassAutoBuilder - self-referencing classes", () => {
	it("builds a class that refers to itself", () => {
		const root = TreeNodeBuilder.create().value(1).children([]).build();
		const child = TreeNodeBuilder.create().value(2).parent(root).children([]).build();

		expect(child).toBeInstanceOf(TreeNode);
		expect(child.parent).toBeInstanceOf(TreeNode);
		expect(child.depth()).toBe(1);
	});

	it("still checks the required properties of a self-referencing class at compile time", () => {
		const incomplete = TreeNodeBuilder.create().children([]);

		// @ts-expect-error - `value` is required and not set
		expect(() => incomplete.buildWithoutRuntimeValidation()).not.toThrow();
	});

	it("validates the required fields of a self-referencing class at runtime", () => {
		expect(() => TreeNodeBuilder.create().children([]).buildWithoutCompileTimeValidation()).toThrow(
			"Missing required fields: value",
		);
	});
});

describe("ClassPath - where a path stops", () => {
	it("stops at the first repeat of a self-referencing class", () => {
		const paths: ClassPath<TreeNode>[] = ["value", "parent", "children"];
		expectSameType<"value" | "parent" | "children">()(paths[0]);

		// @ts-expect-error - a path does not go back into a class it already passed through
		const repeated: ClassPath<TreeNode> = "parent.value";

		expect([...paths, repeated]).toHaveLength(4);
	});

	it("stops at built-in values and still follows a nested class", () => {
		const paths: ClassPath<Meeting>[] = ["title", "at", "attendees", "room", "room.name", "room.floor"];
		expectSameType<"title" | "at" | "attendees" | "room" | "room.name" | "room.floor">()(paths[0]);

		expect(paths).toHaveLength(6);
	});

	it("rejects a path into a member of a built-in value", () => {
		const builder = MeetingBuilder.create();

		// @ts-expect-error - `getTime` is a method of Date, not a field of the meeting
		const intoDate = builder.setRequiredFields(["at.getTime"]);
		// @ts-expect-error - `size` is a member of Map, not a field of the meeting
		const intoMap = builder.setRequiredFields(["attendees.size"]);

		expect([intoDate, intoMap]).toHaveLength(2);
	});
});
