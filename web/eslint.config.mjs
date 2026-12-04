import { frontendRules } from "./scripts/frontend-lint-rules.mjs";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import jsxA11y from "eslint-plugin-jsx-a11y";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "build/**",
      "coverage/**",
      "node_modules/**",
    ],
  },
  {
    files: ["src/**/*.{ts,tsx,mjs}", "browser-tests/**/*.ts", "smoke-tests/**/*.ts", "vite.config.ts", "vitest.config.ts", "playwright.config.ts", "playwright.smoke.config.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      nexus: { rules: frontendRules },
      "@typescript-eslint": tseslint.plugin,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "jsx-a11y": jsxA11y,
    },
    rules: {
      "nexus/dependency-direction": "error",
      "nexus/file-contract": "error",
      "nexus/directory-doc": "error",
      "nexus/semantic-style-owners": "error",
      "no-alert": "error",
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 JSX props 使用 camelCase；协议对象字段不要放在 JSX attribute 上。",
        },
        {
          selector: "ExportNamedDeclaration > FunctionDeclaration[id.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 exported 函数名使用 camelCase。",
        },
        {
          selector: "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 exported 变量名使用 camelCase。",
        },
        {
          selector: "ExportAllDeclaration",
          message: "禁止使用 export * 通配转发，显式导出所需符号。",
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    files: ["src/lib/desktop-bridge/index.ts", "src/lib/websocket/index.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 JSX props 使用 camelCase；协议对象字段不要放在 JSX attribute 上。",
        },
        {
          selector: "ExportNamedDeclaration > FunctionDeclaration[id.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 exported 函数名使用 camelCase。",
        },
        {
          selector: "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 exported 变量名使用 camelCase。",
        },
      ],
    },
  },
  {
    files: ["src/features/**/*.{ts,tsx}", "src/pages/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/button-styles",
                "**/form-control-styles",
                "**/choice-styles",
                "**/field-accessibility",
                "**/anchored-overlay-model",
              ],
              message: "业务层不得直接导入 shared/ui 原语内部样式或定位模型，请通过公开原语组件消费。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/features/settings/**/*.tsx"],
    ignores: ["**/*.test.tsx", "**/*.spec.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 JSX props 使用 camelCase；协议对象字段不要放在 JSX attribute 上。",
        },
        {
          selector: "ExportNamedDeclaration > FunctionDeclaration[id.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 exported 函数名使用 camelCase。",
        },
        {
          selector: "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=/^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*$/]",
          message: "前端 exported 变量名使用 camelCase。",
        },
        {
          selector: "ExportAllDeclaration",
          message: "禁止使用 export * 通配转发，显式导出所需符号。",
        },
        {
          selector: "JSXOpeningElement[name.name=/^(input|textarea|select)$/]",
          message: "设置页必须使用共享表单原语（UiInput / UiTextarea / UiCheckboxRow / UiSegmentedControl），禁止直接使用原生 input/textarea/select。",
        },
      ],
    },
  },
  {
    files: ["src/**/api/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              message: "api/ 模块负责纯数据请求，不得依赖 React。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.test.{ts,tsx,mjs}", "src/**/*.spec.{ts,tsx,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "fs", message: "行为测试禁止读取源码文本；静态结构规则请写入 web/scripts/ 合同检查。" },
            { name: "node:fs", message: "行为测试禁止读取源码文本；静态结构规则请写入 web/scripts/ 合同检查。" },
            { name: "vite", message: "行为测试禁止启动 Vite SSR 服务器。" },
            { name: "typescript", message: "行为测试禁止手写 TS 转译。" },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/data-(?:recovery|resource-state)-/]",
          message: "行为测试禁止按内部 data-recovery-*/data-resource-state-* 属性定位，请使用用户可感知的 ARIA role 或文本断言。",
        },
      ],
    },
  },
);
