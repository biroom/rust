import {
  Permission,
  DataPermission,
  PermissionCondition,
  RushError,
} from '../types';

interface PermissionValidationResult {
  valid: boolean;
  reasons: string[];
  warnings: string[];
  issues: any[];
}

interface DataPermissionValidationResult {
  valid: boolean;
  errors: DataPermissionError[];
  warnings: string[];
}

interface DataPermissionError {
  field: string;
  type: string;
  message: string;
  expected?: any;
  received?: any;
}

export class PermissionManager {
  private permissions: Map<string, Permission> = new Map();
  private dataPermissions: Map<string, DataPermission> = new Map();
  private permissionCache: Map<string, { permission: Permission; timestamp: number }> = new Map();
  private cacheTimeout: number = 60000;

  public async setPermissions(permissions: Permission[]): Promise<void> {
    this.permissions.clear();
    for (const permission of permissions) {
      this.permissions.set(permission.id, permission);
      if (permission.expiresAt) {
        this.permissionCache.set(permission.id, {
          permission,
          timestamp: Date.now(),
        });
      }
    }
  }

  public async setDataPermissions(dataPermissions: DataPermission[]): Promise<void> {
    this.dataPermissions.clear();
    for (const dp of dataPermissions) {
      this.dataPermissions.set(dp.field, dp);
    }
  }

  public async validateRequestPermissions(
    requiredPermissions: Permission[]
  ): Promise<PermissionValidationResult> {
    const result: PermissionValidationResult = {
      valid: true,
      reasons: [],
      warnings: [],
      issues: [],
    };

    for (const required of requiredPermissions) {
      const validation = await this.validateSinglePermission(required);
      if (!validation.valid) {
        result.valid = false;
        result.reasons.push(...validation.reasons);
        result.issues.push(...validation.issues);
      }
      result.warnings.push(...validation.warnings);
    }

    return result;
  }

  private async validateSinglePermission(permission: Permission): Promise<PermissionValidationResult> {
    const result: PermissionValidationResult = {
      valid: true,
      reasons: [],
      warnings: [],
      issues: [],
    };

    if (permission.expiresAt && permission.expiresAt < Date.now()) {
      result.valid = false;
      result.reasons.push(`Permission ${permission.id} has expired`);
      result.issues.push({
        type: 'expired',
        permission,
        required: permission,
        reason: 'Permission has expired',
      });
      return result;
    }

    const cached = this.permissionCache.get(permission.id);
    if (cached && Date.now() - cached.timestamp > this.cacheTimeout) {
      this.permissionCache.delete(permission.id);
    }

    const stored = this.permissions.get(permission.id);
    if (!stored) {
      result.valid = false;
      result.reasons.push(`Permission ${permission.id} not found`);
      result.issues.push({
        type: 'missing',
        permission: null,
        required: permission,
        reason: 'Permission not found in store',
      });
      return result;
    }

    if (!this.matchPermission(stored, permission)) {
      result.valid = false;
      result.reasons.push(`Permission ${permission.id} does not match required permission`);
      result.issues.push({
        type: 'insufficient',
        permission: stored,
        required: permission,
        reason: 'Stored permission does not match required permission',
      });
      return result;
    }

    if (permission.conditions && permission.conditions.length > 0) {
      const conditionValidation = this.validateConditions(permission.conditions);
      if (!conditionValidation.valid) {
        result.valid = false;
        result.reasons.push(...conditionValidation.reasons);
        result.issues.push(...conditionValidation.issues);
      }
      result.warnings.push(...conditionValidation.warnings);
    }

    return result;
  }

  private matchPermission(stored: Permission, required: Permission): boolean {
    if (stored.name !== required.name) return false;
    if (stored.type !== required.type) return false;
    if (stored.scope !== required.scope) return false;
    if (required.resource && stored.resource !== required.resource) return false;
    if (required.action && stored.action !== required.action) return false;
    return true;
  }

  private validateConditions(conditions: PermissionCondition[]): PermissionValidationResult {
    const result: PermissionValidationResult = {
      valid: true,
      reasons: [],
      warnings: [],
      issues: [],
    };

    return result;
  }

  public async validateDataPermissions(
    data: Record<string, any>,
    operation: 'read' | 'write' | 'delete' | 'update'
  ): Promise<DataPermissionValidationResult> {
    const result: DataPermissionValidationResult = {
      valid: true,
      errors: [],
      warnings: [],
    };

    for (const [field, dataPermission] of this.dataPermissions) {
      if (data.hasOwnProperty(field)) {
        const fieldValidation = this.validateFieldPermission(
          field,
          data[field],
          dataPermission,
          operation
        );
        if (!fieldValidation.valid) {
          result.valid = false;
          result.errors.push(...fieldValidation.errors);
        }
        result.warnings.push(...fieldValidation.warnings);
      } else if (dataPermission.validation?.required) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'required',
          message: `Field ${field} is required but not present`,
        });
      }
    }

    return result;
  }

  private validateFieldPermission(
    field: string,
    value: any,
    dataPermission: DataPermission,
    operation: string
  ): DataPermissionValidationResult {
    const result: DataPermissionValidationResult = {
      valid: true,
      errors: [],
      warnings: [],
    };

    if (!dataPermission.operations.includes(operation as any)) {
      result.valid = false;
      result.errors.push({
        field,
        type: 'operation_denied',
        message: `Operation ${operation} is not allowed on field ${field}`,
      });
    }

    if (dataPermission.validation) {
      const validation = dataPermission.validation;
      
      if (validation.type && !this.validateType(value, validation.type)) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'type_mismatch',
          message: `Field ${field} has invalid type`,
          expected: validation.type,
          received: typeof value,
        });
      }

      if (validation.minLength && value?.length < validation.minLength) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'min_length',
          message: `Field ${field} length is less than minimum`,
          expected: validation.minLength,
          received: value?.length,
        });
      }

      if (validation.maxLength && value?.length > validation.maxLength) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'max_length',
          message: `Field ${field} length exceeds maximum`,
          expected: validation.maxLength,
          received: value?.length,
        });
      }

      if (validation.pattern && typeof value === 'string' && !validation.pattern.test(value)) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'pattern',
          message: `Field ${field} does not match required pattern`,
          expected: validation.pattern.toString(),
          received: value,
        });
      }

      if (validation.custom && !validation.custom(value)) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'custom',
          message: `Field ${field} failed custom validation`,
          received: value,
        });
      }
    }

    if (dataPermission.filter) {
      const filterValidation = this.validateDataFilter(field, value, dataPermission.filter);
      if (!filterValidation.valid) {
        result.valid = false;
        result.errors.push(...filterValidation.errors);
      }
      result.warnings.push(...filterValidation.warnings);
    }

    return result;
  }

  private validateType(value: any, expectedType: string): boolean {
    const actualType = Array.isArray(value) ? 'array' : typeof value;
    if (expectedType === 'date') {
      return !isNaN(Date.parse(value));
    }
    return actualType === expectedType;
  }

  private validateDataFilter(
    field: string,
    value: any,
    filter: any
  ): DataPermissionValidationResult {
    const result: DataPermissionValidationResult = {
      valid: true,
      errors: [],
      warnings: [],
    };

    if (filter.allowedValues && !filter.allowedValues.includes(value)) {
      result.valid = false;
      result.errors.push({
        field,
        type: 'not_allowed',
        message: `Value of field ${field} is not in allowed list`,
        expected: filter.allowedValues,
        received: value,
      });
    }

    if (filter.deniedValues && filter.deniedValues.includes(value)) {
      result.valid = false;
      result.errors.push({
        field,
        type: 'denied',
        message: `Value of field ${field} is in denied list`,
        received: value,
      });
    }

    if (filter.range) {
      if (filter.range.min !== undefined && value < filter.range.min) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'below_range',
          message: `Value of field ${field} is below minimum`,
          expected: filter.range.min,
          received: value,
        });
      }
      if (filter.range.max !== undefined && value > filter.range.max) {
        result.valid = false;
        result.errors.push({
          field,
          type: 'above_range',
          message: `Value of field ${field} is above maximum`,
          expected: filter.range.max,
          received: value,
        });
      }
    }

    if (filter.pattern && typeof value === 'string' && !filter.pattern.test(value)) {
      result.valid = false;
      result.errors.push({
        field,
        type: 'pattern',
        message: `Value of field ${field} does not match filter pattern`,
        expected: filter.pattern.toString(),
        received: value,
      });
    }

    if (filter.custom && !filter.custom(value)) {
      result.valid = false;
      result.errors.push({
        field,
        type: 'custom',
        message: `Value of field ${field} failed custom filter`,
        received: value,
      });
    }

    return result;
  }

  public hasPermission(permissionId: string): boolean {
    return this.permissions.has(permissionId);
  }

  public getPermission(permissionId: string): Permission | undefined {
    return this.permissions.get(permissionId);
  }

  public clearPermissions(): void {
    this.permissions.clear();
    this.permissionCache.clear();
  }

  public async refreshPermissions(): Promise<void> {
    const now = Date.now();
    for (const [id, cached] of this.permissionCache) {
      if (now - cached.timestamp > this.cacheTimeout) {
        this.permissionCache.delete(id);
      }
    }
  }
}
