---
"@cerios/cerios-builder": patch
---

Fix a property whose own name contains a dot, such as `"odata.type"`, not working as a required field. The runtime check split every required field on `.` and looked for a nested object, so such a property was reported missing even when it was set, and `clearOptionalProperties()` dropped it:

```ts
class EntityBuilder extends CeriosAutoBuilder<Entity>() {
	constructor(data?: Partial<Entity>) {
		super(data, { requiredFields: { "odata.type": true, id: true } });
	}
}

new EntityBuilder()["odata.type"]("#Entity").id("1").build();
// was: CeriosBuilderError: Missing required fields: odata.type
```

A required field now refers to the property with that exact name when the builder holds one, and is read as a nested path otherwise. Nested paths such as `"address.city"` work as before. This applies to the constructor options, `setRequiredFields()`, the static templates, and all four builders.
