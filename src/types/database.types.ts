export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalPostgres: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      attendance_adjustments: {
        Row: {
          created_at: string
          current_status: string | null
          decided_at: string | null
          decided_by: string | null
          employee_id: string
          id: string
          reason: string
          requested_first_in: string | null
          requested_last_out: string | null
          requested_minutes_worked: number | null
          requested_status: string
          status: Database["public"]["Enums"]["attendance_adjustment_status"]
          updated_at: string
          work_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_status?: string | null
          decided_at?: string | null
          decided_by?: string | null
          employee_id: string
          id?: string
          reason: string
          requested_first_in?: string | null
          requested_last_out?: string | null
          requested_minutes_worked?: number | null
          requested_status: string
          status?: Database["public"]["Enums"]["attendance_adjustment_status"]
          updated_at?: string
          work_date: string
        }
        Update: {
          created_at?: string
          current_status?: string | null
          decided_at?: string | null
          decided_by?: string | null
          employee_id?: string
          id?: string
          reason?: string
          requested_first_in?: string | null
          requested_last_out?: string | null
          requested_minutes_worked?: number | null
          requested_status?: string
          status?: Database["public"]["Enums"]["attendance_adjustment_status"]
          updated_at?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_adjustments_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_adjustments_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_adjustments_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_adjustments_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_daily: {
        Row: {
          created_at: string
          employee_id: string
          first_in: string | null
          id: string
          last_out: string | null
          minutes_worked: number | null
          status: string | null
          updated_at: string
          work_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          first_in?: string | null
          id?: string
          last_out?: string | null
          minutes_worked?: number | null
          status?: string | null
          updated_at?: string
          work_date: string
        }
        Update: {
          created_at?: string
          employee_id?: string
          first_in?: string | null
          id?: string
          last_out?: string | null
          minutes_worked?: number | null
          status?: string | null
          updated_at?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_daily_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_daily_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_raw_punches: {
        Row: {
          created_at: string
          direction: Database["public"]["Enums"]["punch_direction"]
          employee_id: string
          id: string
          punch_timestamp: string
          source: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          direction?: Database["public"]["Enums"]["punch_direction"]
          employee_id: string
          id?: string
          punch_timestamp: string
          source?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          direction?: Database["public"]["Enums"]["punch_direction"]
          employee_id?: string
          id?: string
          punch_timestamp?: string
          source?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_raw_punches_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_raw_punches_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          changed_at: string
          changed_by: string | null
          id: string
          new_data: Json | null
          old_data: Json | null
          record_id: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          changed_at?: string
          changed_by?: string | null
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          record_id: string
          table_name: string
        }
        Update: {
          action?: string
          changed_at?: string
          changed_by?: string | null
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          record_id?: string
          table_name?: string
        }
        Relationships: []
      }
      departments: {
        Row: {
          code: string
          created_at: string
          head_employee_id: string | null
          id: string
          is_active: boolean
          location_id: string | null
          name: string
          parent_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          head_employee_id?: string | null
          id?: string
          is_active?: boolean
          location_id?: string | null
          name: string
          parent_id?: string | null
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          head_employee_id?: string | null
          id?: string
          is_active?: boolean
          location_id?: string | null
          name?: string
          parent_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_head_employee_id_fkey"
            columns: ["head_employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "departments_head_employee_id_fkey"
            columns: ["head_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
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
            foreignKeyName: "departments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_confidential: {
        Row: {
          bank_iban: string | null
          base_salary: number | null
          created_at: string
          employee_id: string
          national_id: string | null
          notes: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bank_iban?: string | null
          base_salary?: number | null
          created_at?: string
          employee_id: string
          national_id?: string | null
          notes?: string | null
          updated_at?: string
        }
        Update: {
          bank_iban?: string | null
          base_salary?: number | null
          created_at?: string
          employee_id?: string
          national_id?: string | null
          notes?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_confidential_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: true
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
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
          created_at: string
          document_type: Database["public"]["Enums"]["document_type"]
          employee_id: string
          file_name: string
          id: string
          mime_type: string
          size_bytes: number
          storage_path: string
          updated_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_type?: Database["public"]["Enums"]["document_type"]
          employee_id: string
          file_name: string
          id?: string
          mime_type?: string
          size_bytes?: number
          storage_path: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          document_type?: Database["public"]["Enums"]["document_type"]
          employee_id?: string
          file_name?: string
          id?: string
          mime_type?: string
          size_bytes?: number
          storage_path?: string
          updated_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_documents_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          avatar_url: string | null
          created_at: string
          date_of_birth: string | null
          department_id: string | null
          employee_code: string
          employment_status: Database["public"]["Enums"]["employment_status"]
          first_name: string
          hire_date: string
          id: string
          last_name: string
          location_id: string | null
          manager_id: string | null
          personal_email: string | null
          phone: string | null
          termination_date: string | null
          title: string
          updated_at: string
          work_email: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          date_of_birth?: string | null
          department_id?: string | null
          employee_code: string
          employment_status?: Database["public"]["Enums"]["employment_status"]
          first_name: string
          hire_date: string
          id?: string
          last_name: string
          location_id?: string | null
          manager_id?: string | null
          personal_email?: string | null
          phone?: string | null
          termination_date?: string | null
          title: string
          updated_at?: string
          work_email: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          date_of_birth?: string | null
          department_id?: string | null
          employee_code?: string
          employment_status?: Database["public"]["Enums"]["employment_status"]
          first_name?: string
          hire_date?: string
          id?: string
          last_name?: string
          location_id?: string | null
          manager_id?: string | null
          personal_email?: string | null
          phone?: string | null
          termination_date?: string | null
          title?: string
          updated_at?: string
          work_email?: string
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
            referencedRelation: "directory_profiles"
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
      holidays: {
        Row: {
          created_at: string
          holiday_date: string
          id: string
          is_optional: boolean
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          holiday_date: string
          id?: string
          is_optional?: boolean
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          holiday_date?: string
          id?: string
          is_optional?: boolean
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      leave_balances: {
        Row: {
          carried_over_days: number
          created_at: string
          employee_id: string
          entitled_days: number
          id: string
          leave_type_id: string
          pending_days: number
          updated_at: string
          used_days: number
          year: number
        }
        ComputedFields: never
        Insert: {
          carried_over_days?: number
          created_at?: string
          employee_id: string
          entitled_days?: number
          id?: string
          leave_type_id: string
          pending_days?: number
          updated_at?: string
          used_days?: number
          year?: number
        }
        Update: {
          carried_over_days?: number
          created_at?: string
          employee_id?: string
          entitled_days?: number
          id?: string
          leave_type_id?: string
          pending_days?: number
          updated_at?: string
          used_days?: number
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "leave_balances_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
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
      leave_policies: {
        Row: {
          annual_entitlement_days: number
          created_at: string
          department_id: string | null
          id: string
          leave_type_id: string
          max_carryover_days: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          annual_entitlement_days: number
          created_at?: string
          department_id?: string | null
          id?: string
          leave_type_id: string
          max_carryover_days?: number
          updated_at?: string
        }
        Update: {
          annual_entitlement_days?: number
          created_at?: string
          department_id?: string | null
          id?: string
          leave_type_id?: string
          max_carryover_days?: number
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
      leave_requests: {
        Row: {
          created_at: string
          days_requested: number
          decided_at: string | null
          decided_by: string | null
          employee_id: string
          end_date: string
          id: string
          leave_type_id: string
          reason: string | null
          start_date: string
          status: Database["public"]["Enums"]["leave_request_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          days_requested: number
          decided_at?: string | null
          decided_by?: string | null
          employee_id: string
          end_date: string
          id?: string
          leave_type_id: string
          reason?: string | null
          start_date: string
          status?: Database["public"]["Enums"]["leave_request_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          days_requested?: number
          decided_at?: string | null
          decided_by?: string | null
          employee_id?: string
          end_date?: string
          id?: string
          leave_type_id?: string
          reason?: string | null
          start_date?: string
          status?: Database["public"]["Enums"]["leave_request_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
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
            referencedRelation: "directory_profiles"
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
      leave_settings: {
        Row: {
          created_at: string
          description: string | null
          id: string
          key: string
          updated_at: string
          value: Json
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          key: string
          updated_at?: string
          value: Json
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      leave_types: {
        Row: {
          accrual_rate_days_per_month: number
          code: string
          created_at: string
          id: string
          is_paid: boolean
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accrual_rate_days_per_month?: number
          code: string
          created_at?: string
          id?: string
          is_paid?: boolean
          name: string
          updated_at?: string
        }
        Update: {
          accrual_rate_days_per_month?: number
          code?: string
          created_at?: string
          id?: string
          is_paid?: boolean
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      locations: {
        Row: {
          city: string
          code: string
          country: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          city: string
          code: string
          country?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          updated_at?: string
        }
        Update: {
          city?: string
          code?: string
          country?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          employee_id: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          employee_id?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      directory_profiles: {
        Row: {
          avatar_url: string | null
          department: string | null
          department_id: string | null
          employee_code: string | null
          employment_status:
            | Database["public"]["Enums"]["employment_status"]
            | null
          full_name: string | null
          id: string | null
          location: string | null
          manager_id: string | null
          manager_name: string | null
          title: string | null
          work_email: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "employees_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employees_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "directory_profiles"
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
      notification_log: {
        Row: {
          id: string
          event_type: string
          source_event_id: string
          source_event_table: string
          recipient_email: string
          recipient_role: string
          template_type: string
          status: string
          retry_count: number
          max_retries: number
          error_message: string | null
          error_code: string | null
          created_at: string
          updated_at: string
          sent_at: string | null
          delivered_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          event_type: string
          source_event_id: string
          source_event_table?: string
          recipient_email: string
          recipient_role: string
          template_type: string
          status?: string
          retry_count?: number
          max_retries?: number
          error_message?: string | null
          error_code?: string | null
          created_at?: string
          updated_at?: string
          sent_at?: string | null
          delivered_at?: string | null
        }
        Update: {
          id?: string
          event_type?: string
          source_event_id?: string
          source_event_table?: string
          recipient_email?: string
          recipient_role?: string
          template_type?: string
          status?: string
          retry_count?: number
          max_retries?: number
          error_message?: string | null
          error_code?: string | null
          created_at?: string
          updated_at?: string
          sent_at?: string | null
          delivered_at?: string | null
        }
        Relationships: []
      }
      notification_delivery: {
        Row: {
          id: string
          notification_log_id: string
          resend_message_id: string
          recipient_email: string
          template_type: string
          status: string
          sent_at: string
          delivered_at: string | null
          error_message: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          notification_log_id: string
          resend_message_id: string
          recipient_email: string
          template_type: string
          status?: string
          sent_at?: string
          delivered_at?: string | null
          error_message?: string | null
        }
        Update: {
          id?: string
          notification_log_id?: string
          resend_message_id?: string
          recipient_email?: string
          template_type?: string
          status?: string
          sent_at?: string
          delivered_at?: string | null
          error_message?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      decide_leave_request: {
        Args: { p_decision: string; p_request_id: string }
        Returns: undefined
      }
      submit_leave_request: {
        Args: {
          p_end_date: string
          p_leave_type_id: string
          p_reason?: string | null
          p_start_date: string
        }
        Returns: string
      }
      approve_leave_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      reject_leave_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      cancel_leave_request: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      calculate_working_days: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: number
      }
      get_weekend_days: { Args: Record<PropertyKey, never>; Returns: string[] }
      is_finance_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_hr_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_reporting_line: { Args: { target_employee: string }; Returns: boolean }
      hr_terminate_employee: {
        Args: {
          p_employee_id: string
          p_replacement_manager_id?: string | null
          p_termination_date: string
        }
        Returns: undefined
      }
      jwt_department_id: { Args: Record<PropertyKey, never>; Returns: string }
      jwt_employee_id: { Args: Record<PropertyKey, never>; Returns: string }
      jwt_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["app_role"]
      }
      validate_org_integrity: {
        Args: Record<PropertyKey, never>
        Returns: {
          check_name: string
          detail: Json
          severity: string
        }[]
      }
    }
    Enums: {
      app_role:
        | "super_admin"
        | "hr_admin"
        | "finance_admin"
        | "manager"
        | "employee"
      attendance_adjustment_status: "pending" | "approved" | "rejected"
      document_type:
        | "contract"
        | "id_card"
        | "certificate"
        | "payslip"
        | "other"
      employment_status: "active" | "probation" | "on_leave" | "terminated"
      leave_request_status: "pending" | "approved" | "rejected" | "cancelled"
      punch_direction: "in" | "out"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalPostgres">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export type AttendanceAdjustment = Tables<"attendance_adjustments">
export type AttendanceDaily = Tables<"attendance_daily">
export type AuditLog = Tables<"audit_logs">
export type Department = Tables<"departments">
export type DirectoryProfile = Tables<"directory_profiles">
export type Employee = Tables<"employees">
export type EmployeeDocument = Tables<"employee_documents">
export type Holiday = Tables<"holidays">
export type LeaveBalance = Tables<"leave_balances">
export type LeaveRequest = Tables<"leave_requests">
export type LeaveType = Tables<"leave_types">
export type LeaveSetting = Tables<"leave_settings">
export type Location = Tables<"locations">
export type NotificationLog = Tables<"notification_log">
export type NotificationDelivery = Tables<"notification_delivery">

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "super_admin",
        "hr_admin",
        "finance_admin",
        "manager",
        "employee",
      ],
      attendance_adjustment_status: ["pending", "approved", "rejected"],
      document_type: ["contract", "id_card", "certificate", "payslip", "other"],
      employment_status: ["active", "probation", "on_leave", "terminated"],
      leave_request_status: ["pending", "approved", "rejected", "cancelled"],
      punch_direction: ["in", "out"],
    },
  },
} as const
