// The design system as the app draws it: every shared component in every look and size it has,
// and the colours index.css declares. Nothing is copied here that can be read: the components
// list their own looks and sizes, and a number beside a sample is measured on it once it is
// drawn. What can't be read (the radius and type classes) is held to the code by
// DesignSystemPanel.test.jsx. Development builds only (App.jsx).

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, Palette, Sparkles, Star, X } from "lucide-react";
import {
  AdvancedOptions, Button, BUTTON_SIZES, BUTTON_VARIANTS, Checkbox, Chip, CHIP_LOOKS, cx, FIELD_SIZE, Modal, NUMBER_SIZES,
  NumberInput, ProgressBar, Select, SliderRow, Spinner, TextArea, TextInput, Toggle, Z,
} from "../ui";
import { confirm } from "./confirm";
import Popover from "./filters/Popover";
import ToastStack from "./Toast";

export const RADII = ["rounded-sm", "rounded", "rounded-md", "rounded-app", "rounded-lg", "rounded-xl", "rounded-2xl", "rounded-full"];
export const TYPE_SIZES = ["text-[10px]", "text-[11px]", "text-[12px]", "text-[13px]"];
export const TYPE_WEIGHTS = ["font-normal", "font-medium", "font-semibold"];
export const ICON_SIZES = ["h-3 w-3", "h-4 w-4", "h-5 w-5 stroke-[1.5]", "h-6 w-6 stroke-[1.5]", "h-7 w-7 stroke-[1.5]", "h-8 w-8 stroke-[1.5]"];

/* ── Measuring ──────────────────────────────────────────────── */

const px = (length) => String(Math.round(parseFloat(length) * 100) / 100);

const SPECS = {
  Height: (style) => px(style.height),
  // A squircle draws about half as round as its number.
  Radius: (style) => {
    const radius = parseFloat(style.borderTopLeftRadius);
    const said = radius * 2 >= Math.min(parseFloat(style.height), parseFloat(style.width)) ? "full" : px(radius);
    return style.cornerTopLeftShape && style.cornerTopLeftShape !== "round" ? `${said} ${style.cornerTopLeftShape}` : said;
  },
  Font: (style, element) => (isWordless(element) ? null : px(style.fontSize)),
  // The left one: a Select has more on the right, for its arrow.
  Padding: (style, element) => (isWordless(element) ? null : px(style.paddingLeft)),
};
const SPEC_NAMES = Object.keys(SPECS);
const isWordless = (element) => element.tagName === "BUTTON" && !element.textContent;

// Where the elements of one size differ, each number they have: "14 / 10".
function measure(elements) {
  return Object.fromEntries(SPEC_NAMES.map((name) => {
    const values = elements.map((element) => SPECS[name](getComputedStyle(element), element));
    return [name, [...new Set(values.filter((value) => value !== null))].join(" / ")];
  }));
}

// What `read` finds on the element once it is drawn, and again in the other theme.
function useRead(read) {
  const ref = useRef(null);
  const [found, setFound] = useState(null);
  useLayoutEffect(() => {
    const update = () => setFound(read(ref.current));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [read]);
  return [ref, found];
}

/* ── Layout ─────────────────────────────────────────────────── */

const NAME = "text-[11px] text-muted";
const NUMBER = "text-[11px] tabular-nums text-muted2";

function Section({ title, children }) {
  return (
    <section>
      <h3 className="mb-3 text-[13px] font-semibold text-text">{title}</h3>
      {children}
    </section>
  );
}

function measureSizes(table) {
  const bySize = {};
  for (const cell of table.querySelectorAll("[data-size]")) {
    if (cell.firstElementChild) (bySize[cell.dataset.size] ??= []).push(cell.firstElementChild);
  }
  return Object.fromEntries(Object.entries(bySize).map(([size, elements]) => [size, measure(elements)]));
}

// Looks down and sizes across, then the states; under each size, what it measures.
// `rows`: [{ name, sizes, draw(props) }].
function SizeTable({ sizes, states, rows }) {
  const [ref, specs] = useRead(measureSizes);
  return (
    <table ref={ref} className="w-full table-fixed border-separate border-spacing-x-0 border-spacing-y-1.5">
      <thead>
        <tr className={cx(NUMBER, "text-left")}>
          <th className="w-[108px]" />
          {[...sizes, ...states].map((name) => <th key={name} className="font-normal">{name}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <td className={NAME}>{row.name}</td>
            {sizes.map((size) => (
              <td key={size} data-size={size} className="pr-3">{row.sizes.includes(size) && row.draw({ size })}</td>
            ))}
            {states.map((state) => <td key={state} className="pr-3">{row.draw({ [state]: true })}</td>)}
          </tr>
        ))}
        {SPEC_NAMES.map((name) => (
          <tr key={name} className={NUMBER}>
            <td>{name}</td>
            {sizes.map((size) => <td key={size}>{specs?.[size]?.[name]}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const measureFirst = (samples) => measure([samples.firstElementChild]);
const measureToast = (samples) => measure([samples.querySelector("[data-testid='toast-card']")]);
const measureDialog = (samples) => measure([samples.closest("[role='dialog']")]);

// One component and, of its first sample unless `read` says otherwise, the numbers in `specs`.
function Row({ name, specs = [], read = measureFirst, children }) {
  const [ref, found] = useRead(read);
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className={cx(NAME, "w-24 shrink-0")}>{name}</span>
      <div ref={ref} className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {specs.length > 0 && <span className={cx(NUMBER, "shrink-0")}>{specs.map((spec) => `${spec} ${found?.[spec]}`).join(", ")}</span>}
    </div>
  );
}

/* ── Sections ───────────────────────────────────────────────── */

const BUTTONS = BUTTON_VARIANTS.map((variant) => ({
  name: variant,
  sizes: BUTTON_SIZES,
  draw: (props) => (
    <Button variant={variant} {...props}>{variant.startsWith("icon") ? <Star className="h-4 w-4" /> : "Button"}</Button>
  ),
}));

const OPTIONS = ["Name", "Rating"].map((label) => ({ value: label, label }));

function Fields() {
  const [text, setText] = useState("");
  const [option, setOption] = useState(OPTIONS[0].value);
  const [number, setNumber] = useState(50);
  const sizes = Object.keys(FIELD_SIZE);
  const columns = [...new Set([...NUMBER_SIZES, ...sizes])];
  const field = { value: text, onChange: setText, placeholder: "Placeholder" };
  return (
    <Section title="Fields">
      <SizeTable
        sizes={columns}
        states={["disabled"]}
        rows={[
          { name: "TextInput", sizes, draw: (props) => <TextInput {...field} className="w-full" {...props} /> },
          { name: "leading", sizes, draw: (props) => <TextInput {...field} leading={<Star className="h-4 w-4" />} className="w-full" {...props} /> },
          { name: "Select", sizes, draw: (props) => <Select value={option} onChange={setOption} options={OPTIONS} className="w-full" {...props} /> },
          { name: "NumberInput", sizes: NUMBER_SIZES, draw: (props) => <NumberInput value={number} min={0} max={100} onChange={setNumber} {...props} /> },
        ]}
      />
      <Row name="TextArea" specs={["Radius", "Font", "Padding"]}><TextArea {...field} rows={2} /></Row>
    </Section>
  );
}

function Choices() {
  const [on, setOn] = useState(true);
  const flip = () => setOn(!on);
  return (
    <Section title="Choices">
      <Row name="Toggle" specs={["Height", "Radius"]}>
        <Toggle label="Toggle" on={on} onChange={flip} />
        <Toggle label="Toggle" on={!on} onChange={flip} />
        <Toggle label="Toggle" on disabled />
      </Row>
      <Row name="Checkbox">
        <Checkbox label="Checkbox" checked={on} onChange={flip} />
        <Checkbox label="Checkbox" checked={!on} onChange={flip} />
      </Row>
      {CHIP_LOOKS.map((look) => (
        <Row key={look} name={`Chip ${look}`} specs={SPEC_NAMES}>
          <Chip variant={look} on={on} onClick={flip}>Chip</Chip>
          <Chip variant={look} on={!on} onClick={flip}>Chip</Chip>
          <Chip variant={look} disabled>Chip</Chip>
        </Row>
      ))}
    </Section>
  );
}

function Others() {
  const [value, setValue] = useState(50);
  const slider = { label: "Label", min: 0, max: 100, value, onChange: setValue, suffix: "%" };
  return (
    <Section title="Others">
      <Row name="SliderRow"><SliderRow {...slider} compact className="flex-1" /></Row>
      <Row name="stacked"><SliderRow {...slider} layout="stacked" className="flex-1" /></Row>
      <Row name="AdvancedOptions">
        <AdvancedOptions label="Advanced"><SliderRow {...slider} compact /></AdvancedOptions>
      </Row>
      <Row name="ProgressBar" specs={["Height"]}>
        <ProgressBar label="Under way" value={value / 100} className="flex-1" />
        <ProgressBar label="Stopped" value={value / 100} still className="flex-1" />
      </Row>
      <Row name="Spinner"><Spinner label="Loading" /></Row>
    </Section>
  );
}

const ask = () => confirm({ title: "ConfirmDialog", message: "Message", danger: true });
const TOASTS = [{ id: 1, title: "Title", message: "Message", actions: [{ label: "Primary", primary: true, dismissOnClick: false }, { label: "Secondary", dismissOnClick: false }] }];

function Surfaces() {
  const [open, setOpen] = useState(false);
  return (
    <Section title="Surfaces">
      <Row name="Modal" specs={["Radius"]} read={measureDialog}><Button onClick={ask}>ConfirmDialog</Button></Row>
      <Row name="Popover">
        <Popover label="Popover"><Checkbox label="Checkbox" checked={open} onChange={setOpen} /></Popover>
      </Row>
      <Row name="Toast" specs={["Radius"]} read={measureToast}><ToastStack inline toasts={TOASTS} onDismiss={() => {}} /></Row>
    </Section>
  );
}

const readRadii = (boxes) => [...boxes.children].map((box) => px(getComputedStyle(box.firstElementChild).borderTopLeftRadius));

function Radii() {
  const [ref, found] = useRead(readRadii);
  return (
    <Section title="Radius">
      <div ref={ref} className="flex justify-between">
        {RADII.map((name, index) => (
          <div key={name} className="flex flex-col items-center gap-1">
            <div className={cx("h-14 w-14 bg-[var(--fill-2)]", name)} />
            <span className={NAME}>{name.replace("rounded-", "")}</span>
            <span className={NUMBER}>{found?.[index]}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

const readType = (rows) => ({
  family: getComputedStyle(rows).fontFamily,
  sizes: [...rows.children].map((row) => px(getComputedStyle(row).fontSize)),
});

function Type() {
  const [ref, found] = useRead(readType);
  return (
    <Section title="Type">
      <div ref={ref} className="space-y-1.5">
        {TYPE_SIZES.map((size, index) => (
          <div key={size} className={cx("flex items-baseline gap-3 text-text", size)}>
            <span className={cx(NUMBER, "w-24")}>{found?.sizes[index]}</span>
            {TYPE_WEIGHTS.map((weight) => <span key={weight} className={cx("w-40", weight)}>AfterFrame 照片 2026</span>)}
          </div>
        ))}
      </div>
      <p className={cx(NUMBER, "mt-2 truncate")} title={found?.family}>{found?.family}</p>
    </Section>
  );
}

const readIcons = (rows) => [...rows.children].map((row) => {
  const style = getComputedStyle(row.querySelector("svg"));
  return `${px(style.width)}, line ${px(style.strokeWidth)}`;
});

function Icons() {
  const [ref, found] = useRead(readIcons);
  return (
    <Section title="Icons">
      <div ref={ref} className="flex items-end justify-between">
        {ICON_SIZES.map((size, index) => (
          <div key={size} className="flex flex-col items-center gap-1.5 text-text">
            <div className="flex items-center gap-2">
              <Star className={size} /><FolderPlus className={size} /><Sparkles className={size} />
            </div>
            <span className={NUMBER}>{found?.[index]}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

// "#0e0e10", or "#ffffff 7%" for one that lets through what is under it. One that isn't sRGB
// is left as the canvas says it.
function hex(color) {
  const context = document.createElement("canvas").getContext("2d");
  context.fillStyle = color;
  const said = context.fillStyle;
  if (!said.startsWith("rgba(")) return said;
  const [r, g, b, alpha] = said.match(/[\d.]+/g).map(Number);
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")} ${px(alpha * 100)}%`;
}

// Every colour among the variables <html> has: the ones Tailwind takes, written "6 6 7", and
// the materials, written as CSS colours.
function readColors() {
  const solid = [];
  const materials = [];
  for (const [name, [value]] of document.documentElement.computedStyleMap()) {
    if (!name.startsWith("--") || name.startsWith("--tw-")) continue;
    const written = String(value).trim();
    const isTriplet = CSS.supports("color", `rgb(${written})`);
    const color = isTriplet ? `rgb(${written})` : written;
    if (CSS.supports("color", color)) (isTriplet ? solid : materials).push({ name: name.slice(2), color, said: hex(color) });
  }
  return { solid, materials };
}

function Swatches({ title, colors = [] }) {
  return (
    <Section title={title}>
      <div className="grid grid-cols-6 gap-x-2 gap-y-3">
        {colors.map(({ name, color, said }) => (
          <div key={name} className="min-w-0">
            <div className="h-8 rounded-md shadow-[inset_0_0_0_1px_rgb(var(--text-color)/0.08)]" style={{ background: color }} />
            <div className={cx(NAME, "mt-1 truncate")} title={name}>{name}</div>
            <div className={cx(NUMBER, "truncate")}>{said}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Colors() {
  const [, found] = useRead(readColors);
  return (
    <>
      <Swatches title="Colors" colors={found?.solid} />
      <Swatches title="Materials" colors={found?.materials} />
    </>
  );
}

export function Panel({ onClose }) {
  const { t } = useTranslation("app");
  return (
    <Modal
      z="designSystem"
      onClose={onClose}
      size="w-full max-w-[720px]"
      className="flex max-h-[85vh] flex-col"
      cardProps={{ role: "dialog", "aria-label": "Design System", "data-testid": "design-system" }}
    >
      <div className="flex shrink-0 items-center justify-between py-3 pl-5 pr-3">
        <h2 className="flex items-center gap-2 text-[13.5px] font-semibold text-text"><Palette className="h-4 w-4" />Design System</h2>
        <Button variant="icon" size="xs" className="text-muted2" aria-label={t("dismiss")} onClick={onClose}><X className="h-4 w-4" /></Button>
      </div>
      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 pb-6 pt-1">
        <Section title="Buttons"><SizeTable sizes={BUTTON_SIZES} states={["on", "disabled"]} rows={BUTTONS} /></Section>
        <Fields />
        <Choices />
        <Others />
        <Surfaces />
        <Radii />
        <Type />
        <Icons />
        <Colors />
      </div>
    </Modal>
  );
}

// The button that opens it stands above the sidebar's Settings, at the bottom left.
export default function DesignSystemPanel() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="icon"
        onClick={() => setOpen(true)}
        className="fixed bottom-16 left-4 bg-chrome shadow-menu"
        style={{ zIndex: Z.designSystem - 1 }}
        title="Design System"
      >
        <Palette className="h-4 w-4" />
      </Button>
      {open && <Panel onClose={() => setOpen(false)} />}
    </>
  );
}
