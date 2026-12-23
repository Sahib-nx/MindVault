// MindVault Phase 3 — pure logic unit tests
// ---------------------------------------------------------------------------
// Run with: node --test tests/
//
// These tests cover URL validation and normalization, fallback titles,
// platform/type inference and tag normalization. They need no database.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  detectPlatform,
  fallbackTitleFromUrl,
  inferResourceType,
  parseResourceUrl,
} from "../src/lib/url.ts";
import {
  normalizeTagName,
  parseTagInput,
  sanitizeTagNames,
} from "../src/features/library/tag-utils.ts";

test("accepts http and https links and keeps the original text", () => {
  const secure = parseResourceUrl("  https://example.com/Path?b=2&a=1#part  ");
  assert.equal(secure.ok, true);
  assert.equal(secure.original, "https://example.com/Path?b=2&a=1#part");
  // Query order and fragment are preserved; host is lowercased.
  assert.equal(secure.normalized, "https://example.com/Path?b=2&a=1#part");

  const plain = parseResourceUrl("http://Example.COM:80");
  assert.equal(plain.ok, true);
  assert.equal(plain.normalized, "http://example.com");
});

test("normalizes equivalent links to the same value", () => {
  const variants = [
    "https://EXAMPLE.com/",
    "https://example.com",
    "https://example.com:443",
    "https://example.com/",
  ];
  const normalized = variants.map((value) => {
    const result = parseResourceUrl(value);
    assert.equal(result.ok, true, value);
    return result.normalized;
  });
  assert.equal(new Set(normalized).size, 1);
  assert.equal(normalized[0], "https://example.com");
});

test("rejects unsupported protocols and invalid links", () => {
  const rejected = [
    "",
    "   ",
    "not a url",
    "example.com",
    "javascript:alert(1)",
    "data:text/html,<h1>hi</h1>",
    "file:///C:/secret.txt",
    "ftp://example.com/file",
    "https://",
    "https://localhost",
    `https://example.com/${"a".repeat(2100)}`,
  ];
  for (const value of rejected) {
    const result = parseResourceUrl(value);
    assert.equal(result.ok, false, `Expected rejection for: ${value.slice(0, 40)}`);
    assert.ok(result.error.length > 0);
  }
});

test("builds a readable fallback title from the link", () => {
  assert.equal(
    fallbackTitleFromUrl("https://www.example.com/articles/useful-reading"),
    "useful reading · example.com",
  );
  assert.equal(fallbackTitleFromUrl("https://example.com"), "example.com");
  assert.equal(
    fallbackTitleFromUrl("https://example.com/files/study-notes.pdf"),
    "study notes · example.com",
  );
});

test("infers platform and type from the link", () => {
  assert.equal(detectPlatform("https://www.youtube.com/watch?v=abc"), "youtube");
  assert.equal(detectPlatform("https://youtu.be/abc"), "youtube");
  assert.equal(detectPlatform("https://www.instagram.com/reel/abc/"), "instagram");
  assert.equal(detectPlatform("https://wa.me/123456"), "whatsapp");
  assert.equal(detectPlatform("https://example.com/files/book.pdf"), "document");
  assert.equal(detectPlatform("https://example.com/post"), "website");

  assert.equal(inferResourceType("https://www.youtube.com/watch?v=abc"), "video");
  assert.equal(inferResourceType("https://www.youtube.com/shorts/abc"), "reel");
  assert.equal(inferResourceType("https://www.instagram.com/reel/abc/"), "reel");
  assert.equal(inferResourceType("https://www.instagram.com/p/abc/"), "article");
  assert.equal(inferResourceType("https://example.com/files/guide.pdf"), "pdf");
  assert.equal(inferResourceType("https://example.com/post"), "article");
});

test("normalizes tag names and removes case-insensitive duplicates", () => {
  assert.equal(normalizeTagName("  #React  "), "react");
  assert.equal(normalizeTagName("Machine   Learning"), "machine learning");
  assert.equal(normalizeTagName("   "), "");
  assert.equal(normalizeTagName("#".repeat(3)), "");
  assert.equal(normalizeTagName("a".repeat(80)).length, 50);

  assert.deepEqual(parseTagInput(" React, react , #CSS,  next.js "), ["react", "css", "next.js"]);
  assert.deepEqual(parseTagInput(""), []);
  assert.deepEqual(sanitizeTagNames(["A", "a", " b ", "B", "c"]), ["a", "b", "c"]);

  const many = Array.from({ length: 12 }, (_, index) => `tag${index}`).join(", ");
  assert.equal(parseTagInput(many).length, 8);
});
