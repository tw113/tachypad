import { parser } from "@lezer/markdown";
const samples = [
  "<div>\n<img\n  src=\"a.png\" alt=\"hi\">\n</div>\n",
  "<img src=\"a.png\" alt=\"a > b\" />\n",
];
function dump(node, text, indent="") {
  console.log(indent + node.name + " " + node.from + ":" + node.to + " " + JSON.stringify(text.slice(node.from, node.to)).slice(0, 140));
  for (let c = node.firstChild; c; c = c.nextSibling) dump(c, text, indent + "  ");
}
for (const s of samples) {
  console.log("\n==== " + JSON.stringify(s));
  dump(parser.parse(s).topNode, s);
}
