import ts from 'typescript-eslint'
export default [{files:['src/**/*.tsx'],languageOptions:{parser:ts.parser},rules:{'no-unreachable':'error','no-dupe-keys':'error','react/no-danger':'off','no-debugger':'error','no-constant-condition':'error'}}]
