import { generateGdb, generateLldb, parseNatvis, type Diagnostic, type NatvisSource } from "natvisor";

const xml = `<AutoVisualizer xmlns="http://schemas.microsoft.com/vstudio/debugger/natvis/2010">
  <Type Name="Point"><DisplayString>x={x}</DisplayString></Type>
</AutoVisualizer>`;
const sources: readonly NatvisSource[] = [{ name: "point.natvis", text: xml }];
const parsed = parseNatvis(sources);
for (const result of [generateGdb(parsed), generateLldb(parsed)]) {
  if (result.status !== "success" || !result.code?.includes("natvisor")) {
    throw new Error(JSON.stringify(result.diagnostics));
  }
}
const broken = generateGdb(parseNatvis([{ name: "bad.natvis", text: "<bad" }]));
const diagnostic: Diagnostic | undefined = broken.diagnostics[0];
if (broken.code !== null || diagnostic?.code !== "NV_XML") {
  throw new Error("expected XML diagnostic");
}
