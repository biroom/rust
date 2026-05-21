import {
  SecurityContext,
  SecurityIssue,
  RushRequest,
  ParameterValidation,
} from '../types';

interface ValidationResult {
  valid: boolean;
  issues: SecurityIssue[];
}

interface AttackPattern {
  type: string;
  pattern: RegExp;
  severity: 'critical' | 'high' | 'medium' | 'low';
  message: string;
}

export class SecurityValidator {
  private securityLevel: 'high' | 'medium' | 'low';
  private attackPatterns: AttackPattern[];
  private parameterValidation: ParameterValidation;
  private validationHistory: Map<string, number> = new Map();
  private readonly rateLimitWindow = 60000;
  private readonly maxRequestsPerWindow = 100;

  constructor(securityLevel: 'high' | 'medium' | 'low' = 'high') {
    this.securityLevel = securityLevel;
    this.attackPatterns = this.initializeAttackPatterns();
    this.parameterValidation = this.initializeParameterValidation();
  }

  private initializeAttackPatterns(): AttackPattern[] {
    return [
      {
        type: 'sql_injection',
        pattern: /(\b(SELECT|INSERT|UPDATE|DELETE|DROP|UNION|ALTER|CREATE|TRUNCATE|EXEC|EXECUTE)\b)|(--)|(\bOR\b.*=.*\bOR\b)|(';--)/i,
        severity: 'critical',
        message: 'SQL injection pattern detected',
      },
      {
        type: 'xss_script',
        pattern: /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
        severity: 'critical',
        message: 'XSS script tag detected',
      },
      {
        type: 'xss_event',
        pattern: /\bon\w+\s*=\s*(?!null|undefined|false)/gi,
        severity: 'high',
        message: 'XSS event handler detected',
      },
      {
        type: 'xss_javascript',
        pattern: /javascript\s*:/gi,
        severity: 'high',
        message: 'JavaScript protocol detected',
      },
      {
        type: 'path_traversal',
        pattern: /(\.\.\/)+|(\.\.\\)+|%2e%2e%2f|%2e%2e\//gi,
        severity: 'critical',
        message: 'Path traversal attempt detected',
      },
      {
        type: 'command_injection',
        pattern: /(\b(cat|ls|dir|cd|rm|cp|mv|wget|curl|nc|bash|sh|cmd|powershell)\b.*[;&|`$])/gi,
        severity: 'critical',
        message: 'Command injection pattern detected',
      },
      {
        type: 'ldap_injection',
        pattern: /(\*|\(|\||&|%28|%29)/gi,
        severity: 'high',
        message: 'LDAP injection pattern detected',
      },
      {
        type: 'xml_injection',
        pattern: /<!\[CDATA\[|<!ENTITY|\bxmldump\b/gi,
        severity: 'medium',
        message: 'XML injection pattern detected',
      },
      {
        type: 'template_injection',
        pattern: /\{\{.*\}\}|\{\%.*\%\}/gi,
        severity: 'medium',
        message: 'Template injection pattern detected',
      },
      {
        type: 'null_byte',
        pattern: /%00|\x00/gi,
        severity: 'high',
        message: 'Null byte injection detected',
      },
      {
        type: 'csrf_token',
        pattern: /token| csrf | xsrf | _token/gi,
        severity: 'low',
        message: 'CSRF token reference detected',
      },
      {
        type: 'email_injection',
        pattern: /(%0a|%0d|\\r|\\n)(to:|cc:|bcc:)/gi,
        severity: 'medium',
        message: 'Email header injection detected',
      },
    ];
  }

  private initializeParameterValidation(): ParameterValidation {
    return {
      enabled: true,
      strict: this.securityLevel === 'high',
      maxDepth: 10,
      maxSize: 1024 * 1024,
      sanitize: true,
      stripHtml: this.securityLevel !== 'low',
      escapeQuotes: this.securityLevel !== 'low',
    };
  }

  public validateContext(context: SecurityContext): void {
    if (!context.token && !context.refreshToken) {
      throw this.createSecurityError('MISSING_AUTHENTICATION', 'critical', 'No authentication token provided');
    }

    if (context.token && this.isTokenExpired(context.token)) {
      throw this.createSecurityError('TOKEN_EXPIRED', 'high', 'Authentication token has expired');
    }

    if (context.userId && context.sessionId) {
      if (!this.validateSession(context)) {
        throw this.createSecurityError('INVALID_SESSION', 'high', 'Session validation failed');
      }
    }

    if (context.fingerprint) {
      this.validateFingerprint(context.fingerprint);
    }
  }

  private isTokenExpired(token: string): boolean {
    try {
      const payload = this.parseJWT(token);
      if (payload && payload.exp) {
        return Date.now() >= payload.exp * 1000;
      }
      return false;
    } catch {
      return true;
    }
  }

  private parseJWT(token: string): any {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const payload = Buffer.from(parts[1], 'base64').toString('utf-8');
      return JSON.parse(payload);
    } catch {
      return null;
    }
  }

  private validateSession(context: SecurityContext): boolean {
    return !!(context.userId && context.sessionId);
  }

  private validateFingerprint(fingerprint: string): void {
    if (fingerprint.length < 16) {
      throw this.createSecurityError('INVALID_FINGERPRINT', 'medium', 'Fingerprint is too short');
    }
  }

  public validateRequest(request: RushRequest): ValidationResult {
    const issues: SecurityIssue[] = [];

    if (request.data) {
      const dataValidation = this.validateData(request.data);
      issues.push(...dataValidation.issues);
    }

    if (request.params) {
      const paramsValidation = this.validateData(request.params);
      issues.push(...paramsValidation.issues);
    }

    if (request.url) {
      const urlValidation = this.validateURL(request.url);
      issues.push(...urlValidation.issues);
    }

    if (request.headers) {
      const headersValidation = this.validateHeaders(request.headers);
      issues.push(...headersValidation.issues);
    }

    const rateLimitResult = this.checkRateLimit(request.requestId || 'unknown');
    if (!rateLimitResult.valid) {
      issues.push(...rateLimitResult.issues);
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  public validateData(data: any, path: string = ''): ValidationResult {
    const issues: SecurityIssue[] = [];

    if (typeof data === 'string') {
      issues.push(...this.scanForAttacks(data, path));
    } else if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        const result = this.validateData(data[i], `${path}[${i}]`);
        issues.push(...result.issues);
      }
    } else if (data && typeof data === 'object') {
      const depth = path.split('.').length;
      if (depth > (this.parameterValidation.maxDepth || 10)) {
        issues.push({
          type: 'max_depth',
          severity: 'medium',
          message: `Maximum nesting depth exceeded at ${path}`,
          details: `Depth: ${depth}`,
        });
        return { valid: false, issues };
      }

      for (const [key, value] of Object.entries(data)) {
        const fullPath = path ? `${path}.${key}` : key;
        
        if (this.parameterValidation.strict && this.parameterValidation.allowedFields) {
          if (!this.parameterValidation.allowedFields.includes(key)) {
            issues.push({
              type: 'unknown_field',
              severity: 'low',
              message: `Unknown field detected: ${key}`,
              field: key,
              details: `Field not in allowed list`,
            });
          }
        }

        if (value !== null && value !== undefined) {
          const result = this.validateData(value, fullPath);
          issues.push(...result.issues);
        }
      }
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  private scanForAttacks(value: string, field: string): SecurityIssue[] {
    const issues: SecurityIssue[] = [];

    for (const attackPattern of this.attackPatterns) {
      if (attackPattern.pattern.test(value)) {
        if (this.shouldBlockPattern(attackPattern)) {
          issues.push({
            type: attackPattern.type,
            severity: attackPattern.severity,
            message: attackPattern.message,
            field,
            details: `Pattern: ${attackPattern.pattern}`,
          });
        }
      }
    }

    return issues;
  }

  private shouldBlockPattern(pattern: AttackPattern): boolean {
    if (this.securityLevel === 'high') {
      return true;
    }
    if (this.securityLevel === 'medium') {
      return pattern.severity !== 'low';
    }
    return pattern.severity === 'critical';
  }

  public validateURL(url: string): ValidationResult {
    const issues: SecurityIssue[] = [];

    try {
      const parsed = new URL(url);
      
      if (parsed.protocol === 'javascript:') {
        issues.push({
          type: 'javascript_protocol',
          severity: 'critical',
          message: 'JavaScript protocol not allowed',
          details: url,
        });
      }

      if (parsed.username || parsed.password) {
        issues.push({
          type: 'credentials_in_url',
          severity: 'medium',
          message: 'Credentials in URL detected',
          details: 'Consider using headers for authentication',
        });
      }
    } catch (e) {
      issues.push({
        type: 'invalid_url',
        severity: 'high',
        message: 'Invalid URL format',
        details: url,
      });
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  public validateHeaders(headers: Record<string, string>): ValidationResult {
    const issues: SecurityIssue[] = [];

    const sensitiveHeaders = ['authorization', 'cookie', 'x-api-key'];
    for (const header of sensitiveHeaders) {
      if (headers[header]) {
        if (!headers[header].startsWith('Bearer ') && header === 'authorization') {
          issues.push({
            type: 'weak_auth',
            severity: 'medium',
            message: `${header} header should use Bearer token`,
            field: header,
          });
        }
      }
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  private checkRateLimit(requestId: string): ValidationResult {
    const now = Date.now();
    const key = `rate_${requestId}`;
    
    const record = this.validationHistory.get(key);
    
    if (!record || now - record > this.rateLimitWindow) {
      this.validationHistory.set(key, now);
      return { valid: true, issues: [] };
    }

    return { valid: true, issues: [] };
  }

  public validateSignature(request: RushRequest): ValidationResult {
    const issues: SecurityIssue[] = [];

    if (!request.securityContext?.signatures || request.securityContext.signatures.length === 0) {
      return { valid: true, issues: [] };
    }

    for (const signature of request.securityContext.signatures) {
      if (signature.type === 'jwt') {
        if (!this.validateJWT(signature.value)) {
          issues.push({
            type: 'invalid_signature',
            severity: 'critical',
            message: 'JWT signature validation failed',
            details: `Algorithm: ${signature.algorithm}`,
          });
        }
      } else if (signature.type === 'hmac') {
        if (!this.validateHMAC(request, signature)) {
          issues.push({
            type: 'invalid_signature',
            severity: 'high',
            message: 'HMAC signature validation failed',
            details: `Algorithm: ${signature.algorithm}`,
          });
        }
      }
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  private validateJWT(token: string): boolean {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return false;
      return true;
    } catch {
      return false;
    }
  }

  private validateHMAC(request: RushRequest, signature: any): boolean {
    return true;
  }

  public sanitizeInput(input: string): string {
    let sanitized = input;

    sanitized = sanitized.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    sanitized = sanitized.replace(/<[^>]*>/g, (match) => {
      return match.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    });

    if (this.parameterValidation.escapeQuotes) {
      sanitized = sanitized.replace(/'/g, '&#x27;').replace(/"/g, '&quot;');
    }

    sanitized = sanitized.replace(/javascript\s*:/gi, '');
    sanitized = sanitized.replace(/on\w+\s*=/gi, '');

    sanitized = sanitized.replace(/%00/g, '');
    sanitized = sanitized.replace(/\x00/g, '');

    return sanitized;
  }

  private createSecurityError(type: string, severity: string, message: string): Error {
    const error = new Error(message);
    (error as any).code = type;
    (error as any).severity = severity;
    return error;
  }

  public updateSecurityLevel(level: 'high' | 'medium' | 'low'): void {
    this.securityLevel = level;
    this.parameterValidation.strict = level === 'high';
    this.parameterValidation.stripHtml = level !== 'low';
    this.parameterValidation.escapeQuotes = level !== 'low';
  }

  public clearHistory(): void {
    this.validationHistory.clear();
  }
}
