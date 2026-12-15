// Simulate a request after the Worker has resolved the country. These are
// explicit wire values so an accidental change in the handler breaks the tests.
const country = { "x-rf-checkout-country": "US" }
const confirmation = { "x-rf-purchase-confirmation": "us-adult-v1" }

export const paidCheckoutHeaders = { ...country, ...confirmation }

export const refusedCheckoutHeaders: [string, Record<string, string>][] = [
  ["non-US country", { ...confirmation, "x-rf-checkout-country": "CA" }],
  ["missing country", confirmation],
  ["missing confirmation", country],
  ["wrong confirmation", { ...country, "x-rf-purchase-confirmation": "us-adult-v0" }]
]
