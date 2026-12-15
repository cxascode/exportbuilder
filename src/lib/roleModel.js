const READ_ONLY_ACTIONS = new Set(['view', 'search']);

export const AUTH_ROLE_TERRAFORM_READ_WRITE = {
  resourceName: 'CX_as_Code_Read_Write',
  roleName: 'CX as Code Read/Write',
};

export const AUTH_ROLE_TERRAFORM_READ_ONLY = {
  resourceName: 'CX_as_Code_Read_Only',
  roleName: 'CX as Code Read Only',
};
const ACTION_ORDER = ['add', 'assign', 'delete', 'edit', 'view', 'search', 'manage'];
const SKIP_DOMAINS = new Set(['relate']);

function actionRank(action) {
  const idx = ACTION_ORDER.indexOf(action);
  return idx === -1 ? 999 : idx;
}

export function sortRoleActions(actions) {
  return [...actions].sort((a, b) => {
    const rankDiff = actionRank(a) - actionRank(b);
    if (rankDiff !== 0) return rankDiff;
    return a.localeCompare(b);
  });
}

function hclStringArray(values) {
  return `[${values.map(value => `"${value}"`).join(', ')}]`;
}

function escapeHclString(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

export function parseRolePermission(permission) {
  const raw = String(permission).trim();
  const parts = raw.split(':');

  if (parts.length !== 3) return null;

  const [domain, entityName, action] = parts;
  if (!domain || !entityName || !action) return null;

  return { domain, entityName, action };
}

function shouldSkipDomain(domain) {
  return SKIP_DOMAINS.has(String(domain).trim().toLowerCase());
}

export function getPermissionsResourceType(resource) {
  const candidates = [
    resource?.resourceType,
    resource?.resource_type,
    resource?.type,
    resource?.name,
  ];

  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return '';
}

function normalizeOverrideMap(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function normalizeRolePermissionOverrides(overrides) {
  return {
    addReadOnlyPermissions: normalizeOverrideMap(overrides?.addReadOnlyPermissions),
    addReadWritePermissions: normalizeOverrideMap(overrides?.addReadWritePermissions),
  };
}

function getOverridePermissions(resourceType, overrides) {
  if (!resourceType) {
    return {
      readOnlyPermissions: [],
      readWritePermissions: [],
    };
  }

  return {
    readOnlyPermissions: Array.isArray(overrides?.addReadOnlyPermissions?.[resourceType])
      ? overrides.addReadOnlyPermissions[resourceType]
      : [],
    readWritePermissions: Array.isArray(overrides?.addReadWritePermissions?.[resourceType])
      ? overrides.addReadWritePermissions[resourceType]
      : [],
  };
}

function applyOverridePermissions({
  resourceType,
  overrides,
  rw,
  ro,
  skippedDomains,
  readOnlyOnly,
  includeReadWriteOverrides = true,
}) {
  if (!resourceType) return;

  const { readOnlyPermissions, readWritePermissions } = getOverridePermissions(
    resourceType,
    overrides,
  );

  for (const perm of readOnlyPermissions) {
    addPermissionToMaps({
      permission: perm,
      rw,
      ro,
      skippedDomains,
      readOnlyOnly: true,
    });
  }

  if (!includeReadWriteOverrides) return;

  for (const perm of readWritePermissions) {
    addPermissionToMaps({
      permission: perm,
      rw,
      ro,
      skippedDomains,
      readOnlyOnly,
    });
  }
}

function addPermissionToMaps({
  permission,
  rw,
  ro,
  skippedDomains,
  readOnlyOnly,
}) {
  const parsed = parseRolePermission(permission);
  if (!parsed) return null;

  if (shouldSkipDomain(parsed.domain)) {
    const key = `${parsed.domain}:${parsed.entityName}`;
    skippedDomains.set(key, (skippedDomains.get(key) || 0) + 1);
    return null;
  }

  if (readOnlyOnly && !READ_ONLY_ACTIONS.has(parsed.action)) {
    return null;
  }

  const key = `${parsed.domain}:${parsed.entityName}`;

  if (!rw.has(key)) rw.set(key, new Set());
  rw.get(key).add(parsed.action);

  if (READ_ONLY_ACTIONS.has(parsed.action)) {
    if (!ro.has(key)) ro.set(key, new Set());
    ro.get(key).add(parsed.action);
  }

  return parsed;
}

export function buildPermissionsIndex(permissionsDocument) {
  const resources = Array.isArray(permissionsDocument?.resources)
    ? permissionsDocument.resources
    : [];
  const index = new Map();

  resources.forEach(resource => {
    const resourceType = getPermissionsResourceType(resource);
    if (!resourceType) return;

    index.set(resourceType, {
      resourceType,
      permissions: Array.isArray(resource.permissions) ? resource.permissions : [],
    });
  });

  return index;
}

export function buildScopedRolePolicyMaps({
  managedResourceTypes = [],
  referenceResourceTypes = [],
  permissionsIndex,
  permissionOverrides = {},
  managedReadOnlyOnly = false,
  includeReadWriteOverrides = true,
}) {
  const overrides = normalizeRolePermissionOverrides(permissionOverrides);
  const rw = new Map();
  const ro = new Map();
  const skippedDomains = new Map();
  const missingResourceTypes = [];

  const addResourceType = (resourceType, { readOnlyOnly, applyOverrides }) => {
    const entry = permissionsIndex.get(resourceType);
    if (!entry) {
      missingResourceTypes.push(resourceType);
      return;
    }

    for (const perm of entry.permissions) {
      addPermissionToMaps({
        permission: perm,
        rw,
        ro,
        skippedDomains,
        readOnlyOnly,
      });
    }

    if (!applyOverrides) return;

    applyOverridePermissions({
      resourceType,
      overrides,
      rw,
      ro,
      skippedDomains,
      readOnlyOnly,
      includeReadWriteOverrides,
    });
  };

  managedResourceTypes.forEach(resourceType => {
    addResourceType(resourceType, {
      readOnlyOnly: managedReadOnlyOnly,
      applyOverrides: true,
    });
  });

  referenceResourceTypes.forEach(resourceType => {
    addResourceType(resourceType, {
      readOnlyOnly: true,
      applyOverrides: true,
    });
  });

  return {
    rw,
    ro,
    skippedDomains,
    missingResourceTypes: [...new Set(missingResourceTypes)].sort(),
  };
}

function humanizeApiName(value) {
  if (!value) return '';
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase());
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function renderAuthRoleTerraform({
  resourceName,
  roleName,
  providerVersion,
  policies,
}) {
  const blocks = [...policies.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, actionSet]) => {
      const [domain, entityName] = key.split(':');
      const actions = sortRoleActions(actionSet);

      return `  permission_policies {
    action_set  = ${hclStringArray(actions)}
    domain      = "${domain}"
    entity_name = "${entityName}"
  }`;
    })
    .join('\n\n');

  const descriptionVersion = String(providerVersion || '')
    .trim()
    .replace(/^v/i, '');

  return `resource "genesyscloud_auth_role" "${resourceName}" {
  name        = "${escapeHclString(roleName)}"
  description = "v${escapeHclString(descriptionVersion)}"

${blocks}
}
`;
}

export function formatRoleArtifactVersionLabel(providerVersion) {
  const bare = String(providerVersion || '')
    .trim()
    .replace(/^v/i, '');

  if (!bare || bare === 'latest') {
    return 'unknown';
  }

  return `v${bare}`;
}

export function buildRoleArtifactFilenameBase(privilege, providerVersion) {
  const versionLabel = formatRoleArtifactVersionLabel(providerVersion);
  const kind = privilege === 'readOnly' ? 'read-only' : 'read-write';

  return `cx-as-code-${kind}-role-${versionLabel}`;
}

export function renderAuthRoleCsv(policies) {
  const rows = [];

  for (const [key, actionSet] of [...policies.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [domain, entityName] = key.split(':');
    for (const action of sortRoleActions(actionSet)) {
      rows.push([
        'Yes',
        humanizeApiName(domain),
        humanizeApiName(entityName),
        humanizeApiName(action),
        '',
      ]);
    }
  }

  const header = ['Selected', 'Domain', 'Entity Name', 'Action', 'Conditions'];
  return `${[header, ...rows].map(row => row.map(csvEscape).join(',')).join('\n')}\n`;
}

export function buildGeneratedRoles({
  exportItem,
  permissionsDocument,
  permissionOverrides,
  providerVersion,
}) {
  if (!exportItem) return null;

  const managedResourceTypes = exportItem.primaryResourceTypes || [];
  if (managedResourceTypes.length === 0) return null;

  const referenceResourceTypes = exportItem.firstLevelDependencies || [];
  const permissionsIndex = buildPermissionsIndex(permissionsDocument);
  const versionLabel = String(providerVersion || permissionsDocument?.version || 'unknown').replace(/^v/i, '');

  const readWriteMaps = buildScopedRolePolicyMaps({
    managedResourceTypes,
    referenceResourceTypes,
    permissionsIndex,
    permissionOverrides,
  });

  const readOnlyResourceTypes = [...new Set([...managedResourceTypes, ...referenceResourceTypes])].sort();
  const readOnlyMaps = buildScopedRolePolicyMaps({
    managedResourceTypes: readOnlyResourceTypes,
    referenceResourceTypes: [],
    permissionsIndex,
    permissionOverrides,
    managedReadOnlyOnly: true,
    includeReadWriteOverrides: false,
  });

  return {
    providerVersion: versionLabel,
    managedResourceTypes,
    referenceResourceTypes,
    missingResourceTypes: readWriteMaps.missingResourceTypes,
    readWrite: {
      filenameBase: buildRoleArtifactFilenameBase('readWrite', versionLabel),
      tf: renderAuthRoleTerraform({
        resourceName: AUTH_ROLE_TERRAFORM_READ_WRITE.resourceName,
        roleName: AUTH_ROLE_TERRAFORM_READ_WRITE.roleName,
        providerVersion: versionLabel,
        policies: readWriteMaps.rw,
      }),
      csv: renderAuthRoleCsv(readWriteMaps.rw),
      policyCount: readWriteMaps.rw.size,
    },
    readOnly: {
      filenameBase: buildRoleArtifactFilenameBase('readOnly', versionLabel),
      tf: renderAuthRoleTerraform({
        resourceName: AUTH_ROLE_TERRAFORM_READ_ONLY.resourceName,
        roleName: AUTH_ROLE_TERRAFORM_READ_ONLY.roleName,
        providerVersion: versionLabel,
        policies: readOnlyMaps.ro,
      }),
      csv: renderAuthRoleCsv(readOnlyMaps.ro),
      policyCount: readOnlyMaps.ro.size,
    },
  };
}