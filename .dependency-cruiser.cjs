/** @type {import('dependency-cruiser').IConfiguration} */
const DOMAIN = '^apps/web/src/modules/[^/]+/domain/'

module.exports = {
  forbidden: [
    {
      name: 'domain-isolated',
      severity: 'error',
      from: { path: DOMAIN, pathNot: '\\.test\\.ts$' },
      to: { pathNot: [DOMAIN, '^apps/web/src/shared/', '^packages/contract/src/'] },
    },
    {
      name: 'domain-contract-type-only',
      severity: 'error',
      from: { path: DOMAIN },
      to: { path: '^packages/contract/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'application-no-outer-layers',
      severity: 'error',
      from: { path: '^apps/web/src/modules/[^/]+/application/' },
      to: { path: '^apps/web/src/modules/[^/]+/(infrastructure|interface)/' },
    },
    {
      name: 'modules-via-public-only',
      severity: 'error',
      from: { path: '^apps/web/src/modules/([^/]+)/' },
      to: {
        path: '^apps/web/src/modules/([^/]+)/',
        pathNot: ['^apps/web/src/modules/$1/', '^apps/web/src/modules/[^/]+/[^/]+\\.public\\.ts$'],
      },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    tsConfig: { fileName: 'apps/web/tsconfig.json' },
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
}
