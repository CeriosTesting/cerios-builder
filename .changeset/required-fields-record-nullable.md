---
"@cerios/cerios-builder": patch
---

Fix the record form of `requiredFields` forcing a required property that allows `null` into the list. A listed field counts `null` as missing at runtime, so a property such as `middleName: string | null` had to be listed and could then never be built with its legitimate `null` value:

```ts
// before: leaving out `middleName` was a compile error
super(data, { requiredFields: { id: true, middleName: true } });

PersonBuilder.create().id("1").middleName(null).build();
// CeriosBuilderError: Missing required fields: middleName
```

In `RequiredFieldsRecord<T>`, a required property whose type allows `null` is now optional. Leave it out to accept `null`, or list it to reject `null`. Every other required property must still be listed, so the record keeps failing to compile when a required property is added to the type. Records that list every required property keep compiling. A key given the value `undefined` (`{ id: true, middleName: strict ? true : undefined }`) counts as left out.
