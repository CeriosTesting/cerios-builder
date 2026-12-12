import { describe, expect, it } from "vitest";

import { deepClone } from "../../src/auto-builder-core";
import { CeriosAutoBuilder } from "../../src/cerios-auto-builder";
import { CeriosClassAutoBuilder } from "../../src/cerios-class-auto-builder";

class Stack extends Array<number> {
	peek(): number | undefined {
		return this[this.length - 1];
	}
}

class Registry extends Map<string, { hits: number }> {
	firstKey(): string | undefined {
		return this.keys().next().value;
	}
}

class Tags extends Set<string> {
	joined(): string {
		return [...this].join(",");
	}
}

class Day extends Date {
	iso(): string {
		return this.toISOString().slice(0, 10);
	}
}

class Pattern extends RegExp {
	matches(text: string): boolean {
		return this.test(text);
	}
}

class Link extends URL {
	isSecure(): boolean {
		return this.protocol === "https:";
	}
}

type Machine = {
	stack: Stack;
	registry?: Registry;
	tags?: Tags;
	day?: Day;
	pattern?: Pattern;
	link?: Link;
	cells?: Array<number | undefined>;
};

class MachineBuilder extends CeriosAutoBuilder<Machine>() {}

class Device {
	stack!: Stack;
	cells!: Array<number | undefined>;

	constructor(data?: Partial<Device>) {
		if (data) {
			Object.assign(this, data);
		}
	}
}

class DeviceBuilder extends CeriosClassAutoBuilder(Device) {}

function stackOf(...items: number[]): Stack {
	const stack = new Stack();
	stack.push(...items);
	return stack;
}

function sparseCells(): Array<number | undefined> {
	const cells: Array<number | undefined> = [];
	cells[0] = 1;
	cells[2] = 3;
	cells.length = 5;
	return cells;
}

describe("copying a subclass of a built-in", () => {
	it("keeps an Array subclass, with its own copy of the items", () => {
		const source = stackOf(1, 2);

		const built = new MachineBuilder().stack(source).build();

		expect(built.stack).toBeInstanceOf(Stack);
		expect(built.stack).not.toBe(source);
		expect(built.stack.peek()).toBe(2);
		expect([...built.stack]).toEqual([1, 2]);
		expect(Array.isArray(built.stack)).toBe(true);
	});

	it("keeps Map and Set subclasses, with deep-copied contents", () => {
		const entry = { hits: 1 };
		const registry = new Registry([["a", entry]]);
		const tags = new Tags(["x", "y"]);

		const built = new MachineBuilder().stack(new Stack()).registry(registry).tags(tags).build();

		expect(built.registry).toBeInstanceOf(Registry);
		expect(built.registry?.firstKey()).toBe("a");
		expect(built.registry?.get("a")).toEqual({ hits: 1 });
		expect(built.registry?.get("a")).not.toBe(entry);
		expect(built.tags).toBeInstanceOf(Tags);
		expect(built.tags?.joined()).toBe("x,y");
	});

	it("keeps Date, RegExp and URL subclasses", () => {
		const built = new MachineBuilder()
			.stack(new Stack())
			.day(new Day(0))
			.pattern(new Pattern("^a", "i"))
			.link(new Link("https://example.com/a"))
			.build();

		expect(built.day).toBeInstanceOf(Day);
		expect(built.day?.iso()).toBe("1970-01-01");
		expect(built.pattern).toBeInstanceOf(Pattern);
		expect(built.pattern?.matches("Abc")).toBe(true);
		expect(built.link).toBeInstanceOf(Link);
		expect(built.link?.isSecure()).toBe(true);
		expect(built.link?.pathname).toBe("/a");
	});

	it("leaves plain built-ins plain", () => {
		const copy = deepClone({ list: [1], map: new Map([["k", 1]]), set: new Set([1]), date: new Date(0) });

		expect(Object.getPrototypeOf(copy.list)).toBe(Array.prototype);
		expect(Object.getPrototypeOf(copy.map)).toBe(Map.prototype);
		expect(Object.getPrototypeOf(copy.set)).toBe(Set.prototype);
		expect(Object.getPrototypeOf(copy.date)).toBe(Date.prototype);
	});

	it("keeps the subclass through a class builder, clone() and from()", () => {
		const device = new DeviceBuilder().stack(stackOf(7)).cells([]).clone().build();
		const again = DeviceBuilder.from(device).build();

		expect(device.stack.peek()).toBe(7);
		expect(again.stack).toBeInstanceOf(Stack);
		expect(again.stack).not.toBe(device.stack);
	});
});

describe("copying an array with holes", () => {
	it("keeps the holes and the length", () => {
		const source = sparseCells();

		const copy = deepClone(source);

		expect(copy).not.toBe(source);
		expect(copy.length).toBe(5);
		expect(0 in copy).toBe(true);
		expect(1 in copy).toBe(false);
		expect(2 in copy).toBe(true);
		expect(4 in copy).toBe(false);
		expect(Object.keys(copy)).toEqual(["0", "2"]);
	});

	it("keeps an entry that is explicitly undefined", () => {
		const copy = deepClone([1, undefined, 3]);

		expect(1 in copy).toBe(true);
		expect(copy).toStrictEqual([1, undefined, 3]);
	});

	it("keeps the holes through a setter, a build and a class builder", () => {
		const built = new MachineBuilder().stack(new Stack()).cells(sparseCells()).build();
		const device = new DeviceBuilder().stack(new Stack()).cells(sparseCells()).build();

		expect(1 in (built.cells ?? [])).toBe(false);
		expect(built.cells?.length).toBe(5);
		expect(1 in device.cells).toBe(false);
		expect(device.cells.length).toBe(5);
	});

	it("still copies a self-referencing array", () => {
		const loop: unknown[] = [1];
		loop.push(loop);

		const copy = deepClone(loop);

		expect(copy[1]).toBe(copy);
		expect(copy).not.toBe(loop);
	});
});
