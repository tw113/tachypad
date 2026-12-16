import { parser } from "@lezer/markdown";
const samples = [
  "<img src=\"docs/a.png\" alt=\"hi\">\n",
  "para <img src=\"docs/a.png\" alt=\"hi\"> end\n",
  "<div>\n<img src=\"a.png\">\n</div>\n",
  "<img\n  src=\"a.png\"\n  alt=\"hi\">\n",
  "![alt](a.png)\n",
  "<IMG SRC='a.png' ALT=\"x\">\n",
  "```\n<img src=\"a.png\">\n```\n",
  "> <img src=\"a.png\" alt=\"q\">\n",
  "text\n\n<img src=\"a.png\" width=\"780\">\n\nmore\n",
  "<img src=\"a.png\" alt=\"a > b\">\n",
  "see <img src=\"foo.png\" /> please\n",
  "<p><img src=\"a.png\" alt=\"in p\"></p>\n",
];
function dump(node, text, indent="") {
  const slice = JSON.stringify(text.slice(node.from, node.to)).slice(0, 100);
  console.log(indent + node.name + " " + node.from + ":" + node.to + " " + slice);
  for (let c = node.firstChild; c; c = c.nextSibling) dump(c, text, indent + "  ");
}
for (const s of samples) {
  console.log("\n==== " + JSON.stringify(s).slice(0, 90));
  dump(parser.parse(s).topNode, s);
}
