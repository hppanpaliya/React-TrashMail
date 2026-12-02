import { parseDomains } from "./domains";

test("accepts runtime arrays and the same domains from build-time env strings", () => {
  const domains = ["example.test", "first.example.test, second.example.test"];
  const expected = ["example.test", "first.example.test", "second.example.test"];
  expect(parseDomains(domains)).toEqual(expected);
  expect(parseDomains(JSON.stringify(domains))).toEqual(expected);
  expect(parseDomains(domains.join(","))).toEqual(expected);
});
