---
"@cerios/cerios-builder": patch
---

Fix values of built-in types coming out of `build()` broken. The builder deep-copies the values it holds, and the copy only understood plain objects, arrays, class instances, `Date`, `RegExp`, `Map` and `Set`. Any other built-in was rebuilt as an empty object with the right prototype, which threw as soon as it was used:

```ts
const upload = UploadBuilder.create()
	.content(new Uint8Array([1, 2, 3]))
	.source(new URL("https://example.com/file"))
	.build();

upload.content.length; // TypeError: ... called on incompatible receiver
upload.source.href; // TypeError: Receiver must be an instance of class URL
```

- Binary data (`Buffer`, every typed array, `DataView`, `ArrayBuffer`), `URL` and `URLSearchParams` are now copied into working, independent values.
- An `Error` keeps its `message`, `stack` and `cause`. They were dropped before.
- A value that cannot be copied is passed through as it is, so the builder and the built object share it: `Promise`, `WeakMap`, `WeakSet`, `WeakRef`, `SharedArrayBuffer`, `Blob`, `FormData`, `Headers`, `Request`, `Response`, `AbortController`, `AbortSignal`, `ReadableStream`, `WritableStream`.
- `buildDeepFrozen()` and `buildDeepSealed()` leave typed arrays and `DataView`s as they are, because JavaScript refuses to freeze or seal them. They also leave the values that cannot be copied as they are: the caller still holds the same object, and some of them stop working when frozen (`controller.abort()` throws when its `AbortSignal` is frozen).

This applies to every build variant, `clone()`, `from()` and `buildPartial()`, on both auto builders.
