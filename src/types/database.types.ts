/**
 * Supabase generated TypeScript definitions for the HCM Platform (public schema).
 *
 * Regenerate after migrating staging with:
 *   npx supabase gen types typescript --project-id <ref> --schema public > src/types/database.types.ts
 *
 * Shape kept identical to `supabase gen types typescript` output so a real
 * regeneration is a drop-in replacement.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      locations: {
        Row: {
          id: string
          code: string
          name: string
          city: string
          country: string
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          code: string
          name: string
          city: string
          country: string
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          code?: string
          name?: string
          city?: string
          country?: string
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      departments: {
        Row: {
          id: string
          code: string
          name: string
          parent_id: string | null
          location_id: string | null
          head_employee_id: string | null
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          code: string
          name: string
          parent_id?: string | null
          location_id?: string | null
          head_employee_id?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          code?: string
          name?: string
          parent_id?: string | null
          location_id?: string | null
          head_employee_id?: string | null
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "departments_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "departments_head_employee_id_fkey"
            columns: ["head_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          id: string
          employee_code: string
          first_name: string
          last_name: string
          work_email: string
          personal_email: string | null
          phone: string | null
          title: string
          department_id: string | null
          manager_id: string | null
          location_id: string | null
          employment_status: Database["public"]["Enums"]["employment_status"]
          hire_date: string
          termination_date: string | null
          date_of_birth: string | null
          avatar_url: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          employee_code: string
          first_name: string
          last_name: string
          work_email: string
          personal_email?: string | null
          phone?: string | null
          title: string
          department_id?: string | null
          manager_id?: string | null
          location_id?: string | null
          employment_status?: Database["public"]["Enums"]["employment_status"]
          hire_date: string
          termination_date?: string | null
          date_of_birth?: string | null
          avatar_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          employee_code?: string
          first_name?: string
          last_name?: string
          work_email?: string
          personal_email?: string | null
          phone?: string | null
          title?: string
          department_id?: string | null
          manager_id?: string | null
          location_id?: string | null
          employment_status?: Database["public"]["Enums"]["employment_status"]
          hire_date?: string
          termination_date?: string | null
          date_of_birth?: string | null
          avatar_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employees_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employees_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employees_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_confidential: {
        Row: {
          employee_id: string
          national_id: string | null
          bank_iban: string | null
          base_salary: number | null
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          employee_id: string
          national_id?: string | null
          bank_iban?: string | null
          base_salary?: number | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          employee_id?: string
          national_id?: string | null
          bank_iban?: string | null
          base_salary?: number | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_confidential_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: true
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_documents: {
        Row: {
          id: string
          employee_id: string
          document_type: Database["public"]["Enums"]["document_type"]
          file_name: string
          storage_path: string
          mime_type: string
          size_bytes: number
          uploaded_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          employee_id: string
          document_type?: Database["public"]["Enums"]["document_type"]
          file_name: string
          storage_path: string
          mime_type: string
          size_bytes: number
          uploaded_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          employee_id?: string
          document_type?: Database["public"]["Enums"]["document_type"]
          file_name?: string
          storage_path?: string
          mime_type?: string
          size_bytes?: number
          uploaded_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_documents_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          user_id: string
          employee_id: string | null
          role: Database["public"]["Enums"]["app_role"]
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          employee_id?: string | null
          role: Database["public"]["Enums"]["app_role"]
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          employee_id?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_types: {
        Row: {
          id: string
          code: string
          name: string
          is_paid: boolean
          accrual_rate_days_per_month: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          code: string
          name: string
          is_paid?: boolean
          accrual_rate_days_per_month?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          code?: string
          name?: string
          is_paid?: boolean
          accrual_rate_days_per_month?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      leave_policies: {
        Row: {
          id: string
          leave_type_id: string
          department_id: string | null
          annual_entitlement_days: number
          max_carryover_days: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          leave_type_id: string
          department_id?: string | null
          annual_entitlement_days: number
          max_carryover_days?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          leave_type_id?: string
          department_id?: string | null
          annual_entitlement_days?: number
          max_carryover_days?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_policies_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_policies_leave_type_id_fkey"
            columns: ["leave_type_id"]
            isOneToOne: false
            referencedRelation: "leave_types"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_balances: {
        Row: {
          id: string
          employee_id: string
          leave_type_id: string
          year: number
          entitled_days: number
          carried_over_days: number
          used_days: number
          pending_days: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          employee_id: string
          leave_type_id: string
          year?: number
          entitled_days: number
          carried_over_days?: number
          used_days?: number
          pending_days?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          employee_id?: string
          leave_type_id?: string
          year?: number
          entitled_days?: number
          carried_over_days?: number
          used_days?: number
          pending_days?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_balances_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_balances_leave_type_id_fkey"
            columns: ["leave_type_id"]
            isOneToOne: false
            referencedRelation: "leave_types"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_requests: {
        Row: {
          id: string
          employee_id: string
          leave_type_id: string
          start_date: string
          end_date: string
          days_requested: number
          status: Database["public"]["Enums"]["leave_request_status"]
          reason: string | null
          decided_by: string | null
          decided_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          employee_id: string
          leave_type_id: string
          start_date: string
          end_date: string
          days_requested: number
          status?: Database["public"]["Enums"]["leave_request_status"]
          reason?: string | null
          decided_by?: string | null
          decided_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          employee_id?: string
          leave_type_id?: string
          start_date?: string
          end_date?: string
          days_requested?: number
          status?: Database["public"]["Enums"]["leave_request_status"]
          reason?: string | null
          decided_by?: string | null
          decided_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_leave_type_id_fkey"
            columns: ["leave_type_id"]
            isOneToOne: false
            referencedRelation: "leave_types"
            referencedColumns: ["id"]
          },
        ]
      }
      holidays: {
        Row: {
          id: string
          name: string
          holiday_date: string
          is_optional: boolean
          created_at: string
        }
        Insert: {
          id?: string
          name: string
          holiday_date: string
          is_optional?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          holiday_date?: string
          is_optional?: boolean
          created_at?: string
        }
        Relationships: []
      }
      attendance_raw_punches: {
        Row: {
          id: string
          employee_id: string
          punch_timestamp: string
          direction: Database["public"]["Enums"]["punch_direction"]
          source: string | null
          created_at: string
        }
        Insert: {
          id?: string
          employee_id: string
          punch_timestamp: string
          direction?: Database["public"]["Enums"]["punch_direction"]
          source?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          employee_id?: string
          punch_timestamp?: string
          direction?: Database["public"]["Enums"]["punch_direction"]
          source?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_raw_punches_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_daily: {
        Row: {
          id: string
          employee_id: string
          work_date: string
          first_in: string | null
          last_out: string | null
          minutes_worked: number | null
          status: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          employee_id: string
          work_date: string
          first_in?: string | null
          last_out?: string | null
          minutes_worked?: number | null
          status?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          employee_id?: string
          work_date?: string
          first_in?: string | null
          last_out?: string | null
          minutes_worked?: number | null
          status?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_daily_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_adjustments: {
        Row: {
          id: string
          employee_id: string
          work_date: string
          current_status: string | null
          requested_status: string
          requested_first_in: string | null
          requested_last_out: string | null
          requested_minutes_worked: number | null
          reason: string
          status: Database["public"]["Enums"]["attendance_adjustment_status"]
          decided_by: string | null
          decided_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          employee_id: string
          work_date: string
          current_status?: string | null
          requested_status: string
          requested_first_in?: string | null
          requested_last_out?: string | null
          requested_minutes_worked?: number | null
          reason: string
          status?: Database["public"]["Enums"]["attendance_adjustment_status"]
          decided_by?: string | null
          decided_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          employee_id?: string
          work_date?: string
          current_status?: string | null
          requested_status?: string
          requested_first_in?: string | null
          requested_last_out?: string | null
          requested_minutes_worked?: number | null
          reason?: string
          status?: Database["public"]["Enums"]["attendance_adjustment_status"]
          decided_by?: string | null
          decided_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_adjustments_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_adjustments_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          id: string
          table_name: string
          record_id: string
          action: string
          old_data: Json | null
          new_data: Json | null
          changed_by: string | null
          changed_at: string
        }
        Insert: {
          id?: string
          table_name: string
          record_id: string
          action: string
          old_data?: Json | null
          new_data?: Json | null
          changed_by?: string | null
          changed_at?: string
        }
        Update: {
          id?: string
          table_name?: string
          record_id?: string
          action?: string
          old_data?: Json | null
          new_data?: Json | null
          changed_by?: string | null
          changed_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      directory_profiles: {
        Row: {
          id: string
          employee_code: string
          full_name: string
          title: string
          department: string | null
          department_id: string | null
          location: string | null
          manager_name: string | null
          manager_id: string | null
          work_email: string
          avatar_url: string | null
          employment_status: Database["public"]["Enums"]["employment_status"]
        }
        Relationships: []
      }
    }
    Functions: {
      log_row_changes: { Args: Record<string, never>; Returns: undefined }
      set_updated_at: { Args: Record<string, never>; Returns: undefined }
      validate_org_integrity: {
        Args: Record<string, never>
        Returns: Record<string, unknown>[]
      }
    }
    Enums: {
      employment_status: "active" | "probation" | "on_leave" | "terminated"
      app_role:
        | "super_admin"
        | "hr_admin"
        | "finance_admin"
        | "manager"
        | "employee"
      document_type:
        | "contract"
        | "id_card"
        | "certificate"
        | "payslip"
        | "other"
      leave_request_status:
        | "pending"
        | "approved"
        | "rejected"
        | "cancelled"
      punch_direction: "in" | "out"
      attendance_adjustment_status: "pending" | "approved" | "rejected"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type Employee = Database["public"]["Tables"]["employees"]["Row"]
export type Department = Database["public"]["Tables"]["departments"]["Row"]
export type Location = Database["public"]["Tables"]["locations"]["Row"]
export type EmployeeConfidential =
  Database["public"]["Tables"]["employee_confidential"]["Row"]
export type EmployeeDocument =
  Database["public"]["Tables"]["employee_documents"]["Row"]
export type UserRole = Database["public"]["Tables"]["user_roles"]["Row"]
export type LeaveType = Database["public"]["Tables"]["leave_types"]["Row"]
export type LeaveBalance = Database["public"]["Tables"]["leave_balances"]["Row"]
export type LeaveRequest = Database["public"]["Tables"]["leave_requests"]["Row"]
export type Holiday = Database["public"]["Tables"]["holidays"]["Row"]
export type AuditLog = Database["public"]["Tables"]["audit_logs"]["Row"]
export type AttendanceDaily =
  Database["public"]["Tables"]["attendance_daily"]["Row"]
export type AttendanceAdjustment =
  Database["public"]["Tables"]["attendance_adjustments"]["Row"]
export type DirectoryProfile =
  Database["public"]["Views"]["directory_profiles"]["Row"]

export type AppRole = Database["public"]["Enums"]["app_role"]
export type EmploymentStatus = Database["public"]["Enums"]["employment_status"]
