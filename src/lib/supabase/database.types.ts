export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      access_grants: {
        Row: {
          created_at: string;
          expires_at: string | null;
          granted_by: string;
          id: string;
          kind: string;
          org_id: string;
          plan: string | null;
          reason: string | null;
          revoked_at: string | null;
          source_ref: string | null;
          starts_on: string | null;
          teacher_cap: number | null;
        };
        Insert: {
          created_at?: string;
          expires_at?: string | null;
          granted_by: string;
          id?: string;
          kind: string;
          org_id: string;
          plan?: string | null;
          reason?: string | null;
          revoked_at?: string | null;
          source_ref?: string | null;
          starts_on?: string | null;
          teacher_cap?: number | null;
        };
        Update: {
          created_at?: string;
          expires_at?: string | null;
          granted_by?: string;
          id?: string;
          kind?: string;
          org_id?: string;
          plan?: string | null;
          reason?: string | null;
          revoked_at?: string | null;
          source_ref?: string | null;
          starts_on?: string | null;
          teacher_cap?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "access_grants_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      account_deletions: {
        Row: {
          cancelled_at: string | null;
          close_workspace: boolean;
          delete_after: string;
          profile_id: string;
          reminder_queued_at: string | null;
          requested_at: string;
          successor_id: string | null;
        };
        Insert: {
          cancelled_at?: string | null;
          close_workspace?: boolean;
          delete_after: string;
          profile_id: string;
          reminder_queued_at?: string | null;
          requested_at?: string;
          successor_id?: string | null;
        };
        Update: {
          cancelled_at?: string | null;
          close_workspace?: boolean;
          delete_after?: string;
          profile_id?: string;
          reminder_queued_at?: string | null;
          requested_at?: string;
          successor_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "account_deletions_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "account_deletions_successor_id_fkey";
            columns: ["successor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_import_batches: {
        Row: {
          bank_id: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          imported_at: string | null;
          imported_case_studies: number | null;
          imported_questions: number | null;
          library_folder_id: string | null;
          org_id: string;
          rights_confirmed_at: string;
          source: Json | null;
          status: string;
          updated_at: string;
        };
        Insert: {
          bank_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          imported_at?: string | null;
          imported_case_studies?: number | null;
          imported_questions?: number | null;
          library_folder_id?: string | null;
          org_id: string;
          rights_confirmed_at?: string;
          source?: Json | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          bank_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          imported_at?: string | null;
          imported_case_studies?: number | null;
          imported_questions?: number | null;
          library_folder_id?: string | null;
          org_id?: string;
          rights_confirmed_at?: string;
          source?: Json | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_import_batches_bank_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "ai_import_batches_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_import_batches_library_folder_fkey";
            columns: ["library_folder_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "library_folders";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "ai_import_batches_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_import_chunks: {
        Row: {
          attempts: number;
          batch_id: string;
          created_at: string;
          file_id: string;
          id: string;
          input_tokens: number;
          last_error: string | null;
          org_id: string;
          output_tokens: number;
          page_from: number | null;
          page_to: number | null;
          position: number;
          segments: Json | null;
          status: string;
          updated_at: string;
        };
        Insert: {
          attempts?: number;
          batch_id: string;
          created_at?: string;
          file_id: string;
          id?: string;
          input_tokens?: number;
          last_error?: string | null;
          org_id: string;
          output_tokens?: number;
          page_from?: number | null;
          page_to?: number | null;
          position: number;
          segments?: Json | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          batch_id?: string;
          created_at?: string;
          file_id?: string;
          id?: string;
          input_tokens?: number;
          last_error?: string | null;
          org_id?: string;
          output_tokens?: number;
          page_from?: number | null;
          page_to?: number | null;
          position?: number;
          segments?: Json | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_import_chunks_file_fkey";
            columns: ["file_id", "batch_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "ai_import_files";
            referencedColumns: ["id", "batch_id", "org_id"];
          },
        ];
      };
      ai_import_entries: {
        Row: {
          batch_id: string;
          chunk_id: string | null;
          created_at: string;
          draft: Json | null;
          group_key: string | null;
          id: string;
          item: Json | null;
          kind: string;
          org_id: string;
          position: number;
          reasons: string[];
          source_excerpt: string;
          status: string;
          step: number | null;
          type: string | null;
          updated_at: string;
          version: number;
        };
        Insert: {
          batch_id: string;
          chunk_id?: string | null;
          created_at?: string;
          draft?: Json | null;
          group_key?: string | null;
          id?: string;
          item?: Json | null;
          kind?: string;
          org_id: string;
          position: number;
          reasons?: string[];
          source_excerpt?: string;
          status: string;
          step?: number | null;
          type?: string | null;
          updated_at?: string;
          version?: number;
        };
        Update: {
          batch_id?: string;
          chunk_id?: string | null;
          created_at?: string;
          draft?: Json | null;
          group_key?: string | null;
          id?: string;
          item?: Json | null;
          kind?: string;
          org_id?: string;
          position?: number;
          reasons?: string[];
          source_excerpt?: string;
          status?: string;
          step?: number | null;
          type?: string | null;
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "ai_import_entries_batch_fkey";
            columns: ["batch_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "ai_import_batches";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "ai_import_entries_chunk_fkey";
            columns: ["chunk_id", "batch_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "ai_import_chunks";
            referencedColumns: ["id", "batch_id", "org_id"];
          },
        ];
      };
      ai_import_files: {
        Row: {
          batch_id: string;
          created_at: string;
          id: string;
          kind: string | null;
          org_id: string;
          original_name: string;
          pages: number | null;
          rejected_reason: string | null;
          sha256: string | null;
          size_bytes: number | null;
          status: string;
          storage_path: string | null;
          updated_at: string;
        };
        Insert: {
          batch_id: string;
          created_at?: string;
          id?: string;
          kind?: string | null;
          org_id: string;
          original_name: string;
          pages?: number | null;
          rejected_reason?: string | null;
          sha256?: string | null;
          size_bytes?: number | null;
          status?: string;
          storage_path?: string | null;
          updated_at?: string;
        };
        Update: {
          batch_id?: string;
          created_at?: string;
          id?: string;
          kind?: string | null;
          org_id?: string;
          original_name?: string;
          pages?: number | null;
          rejected_reason?: string | null;
          sha256?: string | null;
          size_bytes?: number | null;
          status?: string;
          storage_path?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_import_files_batch_fkey";
            columns: ["batch_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "ai_import_batches";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      ai_import_object_deletes: {
        Row: {
          batch_id: string;
          org_id: string;
          queued_at: string;
          storage_path: string;
        };
        Insert: {
          batch_id: string;
          org_id: string;
          queued_at?: string;
          storage_path: string;
        };
        Update: {
          batch_id?: string;
          org_id?: string;
          queued_at?: string;
          storage_path?: string;
        };
        Relationships: [];
      };
      ai_usage: {
        Row: {
          calls: number;
          cost_reserved_usd: number;
          cost_used_usd: number;
          input_tokens: number;
          month: string;
          org_id: string;
          output_tokens: number;
          pages_reserved: number;
          pages_used: number;
          updated_at: string;
        };
        Insert: {
          calls?: number;
          cost_reserved_usd?: number;
          cost_used_usd?: number;
          input_tokens?: number;
          month: string;
          org_id: string;
          output_tokens?: number;
          pages_reserved?: number;
          pages_used?: number;
          updated_at?: string;
        };
        Update: {
          calls?: number;
          cost_reserved_usd?: number;
          cost_used_usd?: number;
          input_tokens?: number;
          month?: string;
          org_id?: string;
          output_tokens?: number;
          pages_reserved?: number;
          pages_used?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_usage_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      assignment_attempts: {
        Row: {
          assignment_id: string;
          auto_submitted: boolean;
          id: string;
          max_score: number | null;
          number: number;
          org_id: string;
          revision: number;
          score: number | null;
          started_at: string;
          student_id: string;
          submitted_at: string | null;
        };
        Insert: {
          assignment_id: string;
          auto_submitted?: boolean;
          id?: string;
          max_score?: number | null;
          number: number;
          org_id: string;
          revision?: number;
          score?: number | null;
          started_at?: string;
          student_id: string;
          submitted_at?: string | null;
        };
        Update: {
          assignment_id?: string;
          auto_submitted?: boolean;
          id?: string;
          max_score?: number | null;
          number?: number;
          org_id?: string;
          revision?: number;
          score?: number | null;
          started_at?: string;
          student_id?: string;
          submitted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "assignment_attempts_assignment_org_fkey";
            columns: ["assignment_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "assignments";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "assignment_attempts_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "assignment_attempts_student_id_fkey";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      assignments: {
        Row: {
          bank_id: string | null;
          case_study_id: string | null;
          case_study_records: Json | null;
          class_id: string;
          closes_at: string;
          created_at: string;
          created_by: string | null;
          id: string;
          item_set: Json;
          max_attempts: number;
          opens_at: string;
          org_id: string;
          patient_record: Json | null;
          shuffle_options: boolean;
          title: string;
          updated_at: string;
        };
        Insert: {
          bank_id?: string | null;
          case_study_id?: string | null;
          case_study_records?: Json | null;
          class_id: string;
          closes_at: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          item_set?: Json;
          max_attempts?: number;
          opens_at: string;
          org_id?: string;
          patient_record?: Json | null;
          shuffle_options?: boolean;
          title: string;
          updated_at?: string;
        };
        Update: {
          bank_id?: string | null;
          case_study_id?: string | null;
          case_study_records?: Json | null;
          class_id?: string;
          closes_at?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          item_set?: Json;
          max_attempts?: number;
          opens_at?: string;
          org_id?: string;
          patient_record?: Json | null;
          shuffle_options?: boolean;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "assignments_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "assignments_case_org_fkey";
            columns: ["case_study_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "case_studies";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "assignments_class_org_fkey";
            columns: ["class_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "assignments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "assignments_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      attempt_responses: {
        Row: {
          attempt_id: string;
          breakdown: Json | null;
          groups: Json | null;
          item_id: string;
          max_points: number | null;
          model: string | null;
          org_id: string;
          points: number | null;
          response: Json;
          reveal: Json | null;
          saved_at: string;
        };
        Insert: {
          attempt_id: string;
          breakdown?: Json | null;
          groups?: Json | null;
          item_id: string;
          max_points?: number | null;
          model?: string | null;
          org_id: string;
          points?: number | null;
          response: Json;
          reveal?: Json | null;
          saved_at?: string;
        };
        Update: {
          attempt_id?: string;
          breakdown?: Json | null;
          groups?: Json | null;
          item_id?: string;
          max_points?: number | null;
          model?: string | null;
          org_id?: string;
          points?: number | null;
          response?: Json;
          reveal?: Json | null;
          saved_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "attempt_responses_attempt_org_fkey";
            columns: ["attempt_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "assignment_attempts";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      bank_folders: {
        Row: {
          bank_id: string;
          created_at: string;
          created_by: string | null;
          depth: number;
          id: string;
          name: string;
          org_id: string;
          parent_id: string | null;
        };
        Insert: {
          bank_id: string;
          created_at?: string;
          created_by?: string | null;
          depth?: number;
          id?: string;
          name: string;
          org_id: string;
          parent_id?: string | null;
        };
        Update: {
          bank_id?: string;
          created_at?: string;
          created_by?: string | null;
          depth?: number;
          id?: string;
          name?: string;
          org_id?: string;
          parent_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bank_folders_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "bank_folders_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bank_folders_parent_fkey";
            columns: ["parent_id", "bank_id"];
            isOneToOne: false;
            referencedRelation: "bank_folders";
            referencedColumns: ["id", "bank_id"];
          },
        ];
      };
      bank_practice_shares: {
        Row: {
          bank_id: string;
          class_id: string;
          id: string;
          org_id: string;
          shared_at: string;
          shared_by: string | null;
        };
        Insert: {
          bank_id: string;
          class_id: string;
          id?: string;
          org_id?: string;
          shared_at?: string;
          shared_by?: string | null;
        };
        Update: {
          bank_id?: string;
          class_id?: string;
          id?: string;
          org_id?: string;
          shared_at?: string;
          shared_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bank_practice_shares_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "bank_practice_shares_class_org_fkey";
            columns: ["class_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "bank_practice_shares_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bank_practice_shares_shared_by_fkey";
            columns: ["shared_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      case_studies: {
        Row: {
          archived_from: Database["public"]["Enums"]["content_status"] | null;
          bank_id: string;
          created_at: string;
          created_by: string | null;
          ehr: Json;
          folder_id: string | null;
          id: string;
          org_id: string;
          quiz_position: number;
          status: Database["public"]["Enums"]["content_status"];
          tags: string[];
          title: string;
          updated_at: string;
        };
        Insert: {
          archived_from?: Database["public"]["Enums"]["content_status"] | null;
          bank_id: string;
          created_at?: string;
          created_by?: string | null;
          ehr: Json;
          folder_id?: string | null;
          id?: string;
          org_id: string;
          quiz_position?: number;
          status?: Database["public"]["Enums"]["content_status"];
          tags?: string[];
          title: string;
          updated_at?: string;
        };
        Update: {
          archived_from?: Database["public"]["Enums"]["content_status"] | null;
          bank_id?: string;
          created_at?: string;
          created_by?: string | null;
          ehr?: Json;
          folder_id?: string | null;
          id?: string;
          org_id?: string;
          quiz_position?: number;
          status?: Database["public"]["Enums"]["content_status"];
          tags?: string[];
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "case_studies_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "case_studies_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "case_studies_folder_bank_fkey";
            columns: ["folder_id", "bank_id"];
            isOneToOne: false;
            referencedRelation: "bank_folders";
            referencedColumns: ["id", "bank_id"];
          },
        ];
      };
      case_study_items: {
        Row: {
          bank_id: string;
          case_study_id: string;
          item_id: string;
          org_id: string;
          position: number;
        };
        Insert: {
          bank_id: string;
          case_study_id: string;
          item_id: string;
          org_id: string;
          position: number;
        };
        Update: {
          bank_id?: string;
          case_study_id?: string;
          item_id?: string;
          org_id?: string;
          position?: number;
        };
        Relationships: [
          {
            foreignKeyName: "case_study_items_case_bank_fkey";
            columns: ["case_study_id", "bank_id"];
            isOneToOne: false;
            referencedRelation: "case_studies";
            referencedColumns: ["id", "bank_id"];
          },
          {
            foreignKeyName: "case_study_items_case_org_fkey";
            columns: ["case_study_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "case_studies";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "case_study_items_item_bank_fkey";
            columns: ["item_id", "bank_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "bank_id"];
          },
          {
            foreignKeyName: "case_study_items_item_org_fkey";
            columns: ["item_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      class_members: {
        Row: {
          class_id: string;
          joined_at: string;
          profile_id: string;
        };
        Insert: {
          class_id: string;
          joined_at?: string;
          profile_id: string;
        };
        Update: {
          class_id?: string;
          joined_at?: string;
          profile_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "class_members_class_id_fkey";
            columns: ["class_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "class_members_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      classes: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          invite_token: string;
          join_code: string;
          name: string;
          org_id: string;
          time_zone: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invite_token?: string;
          join_code?: string;
          name: string;
          org_id?: string;
          time_zone?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invite_token?: string;
          join_code?: string;
          name?: string;
          org_id?: string;
          time_zone?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "classes_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "classes_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      email_preferences: {
        Row: {
          assignment_reminders: boolean;
          profile_id: string;
          updated_at: string;
        };
        Insert: {
          assignment_reminders?: boolean;
          profile_id: string;
          updated_at?: string;
        };
        Update: {
          assignment_reminders?: boolean;
          profile_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "email_preferences_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      item_banks: {
        Row: {
          created_at: string;
          created_by: string | null;
          folder_path: string;
          id: string;
          library_folder_id: string | null;
          name: string;
          org_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          folder_path?: string;
          id?: string;
          library_folder_id?: string | null;
          name: string;
          org_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          folder_path?: string;
          id?: string;
          library_folder_id?: string | null;
          name?: string;
          org_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "item_banks_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "item_banks_library_folder_fkey";
            columns: ["library_folder_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "library_folders";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "item_banks_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      item_versions: {
        Row: {
          ai_drafted: string[];
          created_at: string;
          item_id: string;
          org_id: string;
          snapshot: Json;
          version: number;
        };
        Insert: {
          ai_drafted?: string[];
          created_at?: string;
          item_id: string;
          org_id: string;
          snapshot: Json;
          version: number;
        };
        Update: {
          ai_drafted?: string[];
          created_at?: string;
          item_id?: string;
          org_id?: string;
          snapshot?: Json;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "item_versions_item_org_fkey";
            columns: ["item_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "item_versions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      items: {
        Row: {
          ai_drafted: string[];
          answer_key: Json;
          answer_key_confirmed: boolean;
          archived_from: Database["public"]["Enums"]["content_status"] | null;
          bank_id: string;
          cjmm_step: number | null;
          content: Json;
          created_at: string;
          created_by: string | null;
          folder_id: string | null;
          id: string;
          org_id: string;
          quiz_position: number;
          rationale: Json;
          scoring: Json;
          search_vector: unknown;
          status: Database["public"]["Enums"]["content_status"];
          tags: string[];
          type: string;
          updated_at: string;
          variant_of: string | null;
          version: number;
        };
        Insert: {
          ai_drafted?: string[];
          answer_key: Json;
          answer_key_confirmed?: boolean;
          archived_from?: Database["public"]["Enums"]["content_status"] | null;
          bank_id: string;
          cjmm_step?: number | null;
          content: Json;
          created_at?: string;
          created_by?: string | null;
          folder_id?: string | null;
          id?: string;
          org_id: string;
          quiz_position?: number;
          rationale?: Json;
          scoring: Json;
          search_vector?: unknown;
          status?: Database["public"]["Enums"]["content_status"];
          tags?: string[];
          type: string;
          updated_at?: string;
          variant_of?: string | null;
          version?: number;
        };
        Update: {
          ai_drafted?: string[];
          answer_key?: Json;
          answer_key_confirmed?: boolean;
          archived_from?: Database["public"]["Enums"]["content_status"] | null;
          bank_id?: string;
          cjmm_step?: number | null;
          content?: Json;
          created_at?: string;
          created_by?: string | null;
          folder_id?: string | null;
          id?: string;
          org_id?: string;
          quiz_position?: number;
          rationale?: Json;
          scoring?: Json;
          search_vector?: unknown;
          status?: Database["public"]["Enums"]["content_status"];
          tags?: string[];
          type?: string;
          updated_at?: string;
          variant_of?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "items_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "items_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "items_folder_bank_fkey";
            columns: ["folder_id", "bank_id"];
            isOneToOne: false;
            referencedRelation: "bank_folders";
            referencedColumns: ["id", "bank_id"];
          },
          {
            foreignKeyName: "items_variant_of_fkey";
            columns: ["variant_of", "org_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      library_folders: {
        Row: {
          created_at: string;
          created_by: string | null;
          depth: number;
          id: string;
          name: string;
          org_id: string;
          parent_id: string | null;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          depth?: number;
          id?: string;
          name: string;
          org_id: string;
          parent_id?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          depth?: number;
          id?: string;
          name?: string;
          org_id?: string;
          parent_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "library_folders_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "library_folders_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "library_folders_parent_fkey";
            columns: ["parent_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "library_folders";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      org_invites: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          invited_by: string | null;
          org_id: string;
          revoked_at: string | null;
          token_hash: string;
        };
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          email: string;
          expires_at?: string;
          id?: string;
          invited_by?: string | null;
          org_id: string;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          invited_by?: string | null;
          org_id?: string;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "org_invites_accepted_by_fkey";
            columns: ["accepted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "org_invites_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "org_invites_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      orgs: {
        Row: {
          ai_import_enabled: boolean;
          ai_import_monthly_cap_usd: number;
          ai_import_monthly_page_cap: number | null;
          created_at: string;
          emptied_at: string | null;
          founder_id: string | null;
          id: string;
          name: string;
          self_registered: boolean;
        };
        Insert: {
          ai_import_enabled?: boolean;
          ai_import_monthly_cap_usd?: number;
          ai_import_monthly_page_cap?: number | null;
          created_at?: string;
          emptied_at?: string | null;
          founder_id?: string | null;
          id?: string;
          name: string;
          self_registered?: boolean;
        };
        Update: {
          ai_import_enabled?: boolean;
          ai_import_monthly_cap_usd?: number;
          ai_import_monthly_page_cap?: number | null;
          created_at?: string;
          emptied_at?: string | null;
          founder_id?: string | null;
          id?: string;
          name?: string;
          self_registered?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "orgs_founder_id_fkey";
            columns: ["founder_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      participants: {
        Row: {
          display_name: string;
          id: string;
          joined_at: string;
          last_seen_at: string;
          org_id: string;
          profile_id: string | null;
          rejoin_hash: string;
          session_id: string;
        };
        Insert: {
          display_name: string;
          id?: string;
          joined_at?: string;
          last_seen_at?: string;
          org_id: string;
          profile_id?: string | null;
          rejoin_hash: string;
          session_id: string;
        };
        Update: {
          display_name?: string;
          id?: string;
          joined_at?: string;
          last_seen_at?: string;
          org_id?: string;
          profile_id?: string | null;
          rejoin_hash?: string;
          session_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "participants_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "participants_session_org_fkey";
            columns: ["session_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "sessions";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      practice_item_snapshots: {
        Row: {
          answer_key: Json;
          cjmm_step: number | null;
          content: Json;
          created_at: string;
          digest: string;
          item_id: string;
          org_id: string;
          rationale: Json;
          scoring: Json;
          tags: string[];
          type: string;
          version: number;
        };
        Insert: {
          answer_key: Json;
          cjmm_step?: number | null;
          content: Json;
          created_at?: string;
          digest: string;
          item_id: string;
          org_id: string;
          rationale: Json;
          scoring: Json;
          tags: string[];
          type: string;
          version: number;
        };
        Update: {
          answer_key?: Json;
          cjmm_step?: number | null;
          content?: Json;
          created_at?: string;
          digest?: string;
          item_id?: string;
          org_id?: string;
          rationale?: Json;
          scoring?: Json;
          tags?: string[];
          type?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "practice_item_snapshots_item_org_fkey";
            columns: ["item_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      practice_responses: {
        Row: {
          answered_at: string;
          item_id: string;
          max_points: number;
          org_id: string;
          points: number;
          response: Json;
          run_id: string;
          score: Json;
        };
        Insert: {
          answered_at?: string;
          item_id: string;
          max_points: number;
          org_id: string;
          points: number;
          response: Json;
          run_id: string;
          score: Json;
        };
        Update: {
          answered_at?: string;
          item_id?: string;
          max_points?: number;
          org_id?: string;
          points?: number;
          response?: Json;
          run_id?: string;
          score?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "practice_responses_item_org_fkey";
            columns: ["item_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "practice_responses_run_org_fkey";
            columns: ["run_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "practice_runs";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      practice_run_slots: {
        Row: {
          case_study_id: string | null;
          digest: string;
          item_id: string;
          ordinal: number;
          org_id: string;
          run_id: string;
          step: number | null;
        };
        Insert: {
          case_study_id?: string | null;
          digest: string;
          item_id: string;
          ordinal: number;
          org_id: string;
          run_id: string;
          step?: number | null;
        };
        Update: {
          case_study_id?: string | null;
          digest?: string;
          item_id?: string;
          ordinal?: number;
          org_id?: string;
          run_id?: string;
          step?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "practice_run_slots_case_org_fkey";
            columns: ["case_study_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "case_studies";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "practice_run_slots_run_org_fkey";
            columns: ["run_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "practice_runs";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "practice_run_slots_snapshot_fkey";
            columns: ["item_id", "digest"];
            isOneToOne: false;
            referencedRelation: "practice_item_snapshots";
            referencedColumns: ["item_id", "digest"];
          },
        ];
      };
      practice_runs: {
        Row: {
          bank_id: string | null;
          frozen: boolean;
          id: string;
          org_id: string;
          seed: string;
          source_assignment: string | null;
          source_review: boolean | null;
          source_run: string | null;
          started_at: string;
          student_id: string;
        };
        Insert: {
          bank_id?: string | null;
          frozen?: boolean;
          id?: string;
          org_id: string;
          seed?: string;
          source_assignment?: string | null;
          source_review?: boolean | null;
          source_run?: string | null;
          started_at?: string;
          student_id: string;
        };
        Update: {
          bank_id?: string | null;
          frozen?: boolean;
          id?: string;
          org_id?: string;
          seed?: string;
          source_assignment?: string | null;
          source_review?: boolean | null;
          source_run?: string | null;
          started_at?: string;
          student_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "practice_runs_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "practice_runs_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "practice_runs_source_assignment_fkey";
            columns: ["source_assignment", "org_id"];
            isOneToOne: false;
            referencedRelation: "assignments";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "practice_runs_source_run_fkey";
            columns: ["source_run", "org_id"];
            isOneToOne: false;
            referencedRelation: "practice_runs";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "practice_runs_student_id_fkey";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string | null;
          id: string;
          onboarded_at: string | null;
          org_id: string | null;
          profile_prompted_at: string | null;
          program_type: string | null;
          role: Database["public"]["Enums"]["org_role"] | null;
          school_name: string | null;
          student_count: string | null;
          time_zone: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          display_name?: string | null;
          id: string;
          onboarded_at?: string | null;
          org_id?: string | null;
          profile_prompted_at?: string | null;
          program_type?: string | null;
          role?: Database["public"]["Enums"]["org_role"] | null;
          school_name?: string | null;
          student_count?: string | null;
          time_zone?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          display_name?: string | null;
          id?: string;
          onboarded_at?: string | null;
          org_id?: string | null;
          profile_prompted_at?: string | null;
          program_type?: string | null;
          role?: Database["public"]["Enums"]["org_role"] | null;
          school_name?: string | null;
          student_count?: string | null;
          time_zone?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      review_entries: {
        Row: {
          due_at: string | null;
          entered_at: string;
          gap_days: number | null;
          item_id: string;
          last_answered_at: string;
          org_id: string;
          retired_at: string | null;
          student_id: string;
        };
        Insert: {
          due_at?: string | null;
          entered_at?: string;
          gap_days?: number | null;
          item_id: string;
          last_answered_at: string;
          org_id: string;
          retired_at?: string | null;
          student_id: string;
        };
        Update: {
          due_at?: string | null;
          entered_at?: string;
          gap_days?: number | null;
          item_id?: string;
          last_answered_at?: string;
          org_id?: string;
          retired_at?: string | null;
          student_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "review_entries_item_org_fkey";
            columns: ["item_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "review_entries_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "review_entries_student_id_fkey";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      session_item_aggregates: {
        Row: {
          computed_at: string;
          full_marks: number;
          item_id: string;
          item_position: number;
          item_ref: string;
          max_points: number;
          mean_points: number;
          no_marks: number;
          org_id: string;
          partial_marks: number;
          responded: number;
          session_id: string;
        };
        Insert: {
          computed_at?: string;
          full_marks?: number;
          item_id: string;
          item_position: number;
          item_ref: string;
          max_points?: number;
          mean_points?: number;
          no_marks?: number;
          org_id: string;
          partial_marks?: number;
          responded?: number;
          session_id: string;
        };
        Update: {
          computed_at?: string;
          full_marks?: number;
          item_id?: string;
          item_position?: number;
          item_ref?: string;
          max_points?: number;
          mean_points?: number;
          no_marks?: number;
          org_id?: string;
          partial_marks?: number;
          responded?: number;
          session_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "session_item_aggregates_session_org_fkey";
            columns: ["session_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "sessions";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      session_responses: {
        Row: {
          breakdown: Json;
          groups: Json | null;
          id: string;
          item_id: string;
          item_position: number;
          max_points: number;
          model: string;
          org_id: string;
          participant_id: string;
          points: number;
          response: Json;
          reveal: Json | null;
          session_id: string;
          submitted_at: string;
        };
        Insert: {
          breakdown?: Json;
          groups?: Json | null;
          id?: string;
          item_id: string;
          item_position: number;
          max_points: number;
          model: string;
          org_id: string;
          participant_id: string;
          points: number;
          response: Json;
          reveal?: Json | null;
          session_id: string;
          submitted_at?: string;
        };
        Update: {
          breakdown?: Json;
          groups?: Json | null;
          id?: string;
          item_id?: string;
          item_position?: number;
          max_points?: number;
          model?: string;
          org_id?: string;
          participant_id?: string;
          points?: number;
          response?: Json;
          reveal?: Json | null;
          session_id?: string;
          submitted_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "session_responses_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "session_responses_session_org_fkey";
            columns: ["session_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "sessions";
            referencedColumns: ["id", "org_id"];
          },
        ];
      };
      sessions: {
        Row: {
          archived_at: string | null;
          bank_id: string | null;
          case_study_id: string | null;
          case_study_records: Json | null;
          class_id: string | null;
          closed_at: string | null;
          code: string;
          created_at: string;
          current_position: number | null;
          host_id: string;
          id: string;
          item_ends_at: string | null;
          item_set: Json;
          mode: Database["public"]["Enums"]["session_mode"];
          opened_at: string;
          org_id: string;
          patient_record: Json | null;
          reveal: boolean;
          status: Database["public"]["Enums"]["session_status"];
          timer_remaining_ms: number | null;
          timer_seconds: number | null;
          title: string;
          updated_at: string;
        };
        Insert: {
          archived_at?: string | null;
          bank_id?: string | null;
          case_study_id?: string | null;
          case_study_records?: Json | null;
          class_id?: string | null;
          closed_at?: string | null;
          code: string;
          created_at?: string;
          current_position?: number | null;
          host_id: string;
          id?: string;
          item_ends_at?: string | null;
          item_set?: Json;
          mode?: Database["public"]["Enums"]["session_mode"];
          opened_at?: string;
          org_id: string;
          patient_record?: Json | null;
          reveal?: boolean;
          status?: Database["public"]["Enums"]["session_status"];
          timer_remaining_ms?: number | null;
          timer_seconds?: number | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          bank_id?: string | null;
          case_study_id?: string | null;
          case_study_records?: Json | null;
          class_id?: string | null;
          closed_at?: string | null;
          code?: string;
          created_at?: string;
          current_position?: number | null;
          host_id?: string;
          id?: string;
          item_ends_at?: string | null;
          item_set?: Json;
          mode?: Database["public"]["Enums"]["session_mode"];
          opened_at?: string;
          org_id?: string;
          patient_record?: Json | null;
          reveal?: boolean;
          status?: Database["public"]["Enums"]["session_status"];
          timer_remaining_ms?: number | null;
          timer_seconds?: number | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sessions_bank_org_fkey";
            columns: ["bank_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "item_banks";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "sessions_case_org_fkey";
            columns: ["case_study_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "case_studies";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "sessions_class_org_fkey";
            columns: ["class_id", "org_id"];
            isOneToOne: false;
            referencedRelation: "classes";
            referencedColumns: ["id", "org_id"];
          },
          {
            foreignKeyName: "sessions_host_id_fkey";
            columns: ["host_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sessions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
      workspace_billing: {
        Row: {
          billing_email: string | null;
          cancel_at_period_end: boolean;
          created_at: string;
          current_period_end: string | null;
          livemode: boolean;
          org_id: string;
          price_lookup_key: string | null;
          status: string | null;
          stripe_customer_id: string;
          stripe_subscription_id: string | null;
          trial_end: string | null;
          updated_at: string;
        };
        Insert: {
          billing_email?: string | null;
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          livemode: boolean;
          org_id: string;
          price_lookup_key?: string | null;
          status?: string | null;
          stripe_customer_id: string;
          stripe_subscription_id?: string | null;
          trial_end?: string | null;
          updated_at?: string;
        };
        Update: {
          billing_email?: string | null;
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          livemode?: boolean;
          org_id?: string;
          price_lookup_key?: string | null;
          status?: string | null;
          stripe_customer_id?: string;
          stripe_subscription_id?: string | null;
          trial_end?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workspace_billing_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: true;
            referencedRelation: "orgs";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accept_org_invite: {
        Args: {
          p_confirm_move?: boolean;
          p_leaving?: string;
          p_user: string;
          token: string;
        };
        Returns: string;
      };
      account_deletion_preview: {
        Args: never;
        Returns: {
          class_count: number;
          colleagues: Json;
          has_subscription: boolean;
          is_founder: boolean;
          pending_delete_after: string;
          platform_owner: boolean;
          role: string;
          shared_workspace: boolean;
          student_count: number;
          students_depend: boolean;
          workspace_name: string;
        }[];
      };
      add_email_suppression: {
        Args: { p_email: string; p_reason: string };
        Returns: boolean;
      };
      archive_case_study: { Args: { target: string }; Returns: undefined };
      archive_item: { Args: { target: string }; Returns: undefined };
      assignment_report_rows: {
        Args: { target_assignment: string };
        Returns: {
          attempt_id: string;
          attempt_number: number;
          auto_submitted: boolean;
          display_name: string;
          email: string;
          marks: Json;
          max_score: number;
          membership: string;
          score: number;
          scores_released: boolean;
          started_at: string;
          student_id: string;
          submitted_at: string;
        }[];
      };
      begin_attempt_submission: {
        Args: { target_attempt: string };
        Returns: {
          answers: Json;
          item_set: Json;
          refusal: string;
          revision: number;
        }[];
      };
      begin_session_submission: {
        Args: {
          participant: string;
          requested_position?: number;
          target_session: string;
        };
        Returns: {
          item_id: string;
          item_position: number;
          refusal: string;
        }[];
      };
      begin_session_view: {
        Args: { participant: string; target_session: string };
        Returns: {
          refusal: string;
          server_now: string;
          session_ends_at: string;
          session_items: Json;
          session_mode: Database["public"]["Enums"]["session_mode"];
          session_position: number;
          session_remaining_ms: number;
          session_reveal: boolean;
          session_status: Database["public"]["Enums"]["session_status"];
          session_timer_seconds: number;
        }[];
      };
      cancel_account_deletion: { Args: never; Returns: string };
      check_offer_code: {
        Args: { p_code: string; p_user: string };
        Returns: {
          code_id: string;
          offer: string;
        }[];
      };
      claim_assignment_reminders: {
        Args: { lease_seconds?: number; max_rows?: number };
        Returns: {
          assignment_id: string;
          closes_at: string;
          email: string;
          kind: string;
          outbox_id: string;
          student_id: string;
          time_zone: string;
          title: string;
          tries: number;
        }[];
      };
      claim_stripe_event: {
        Args: { p_id: string; p_livemode: boolean; p_type: string };
        Returns: boolean;
      };
      class_progress: {
        Args: { target_class: string };
        Returns: {
          activity_id: string;
          activity_kind: string;
          activity_state: string;
          attempt_number: number;
          attempts_used: number;
          attended: boolean;
          display_name: string;
          email: string;
          membership: string;
          occurred_at: string;
          percent: number;
          points: number;
          possible: number;
          profile_id: string;
          status: string;
          title: string;
        }[];
      };
      class_progress_steps: {
        Args: { target_class: string };
        Returns: {
          answered: number;
          mean_percent: number;
          points: number;
          possible: number;
          profile_id: string;
          step: number;
        }[];
      };
      class_progress_trend: {
        Args: { target_class: string };
        Returns: {
          activity_id: string;
          activity_kind: string;
          answers: number;
          group_key: string;
          group_kind: string;
          occurred_at: string;
          percent: number;
          students: number;
          title: string;
        }[];
      };
      class_roster: {
        Args: { target_class: string };
        Returns: {
          display_name: string;
          email: string;
          joined_at: string;
          profile_id: string;
          signed_in: boolean;
        }[];
      };
      class_session_for_member: {
        Args: { member: string; session_code: string };
        Returns: {
          class_name: string;
        }[];
      };
      complete_assignment_reminder: {
        Args: { message_id?: string; target: string };
        Returns: boolean;
      };
      create_org_invite: {
        Args: { p_email: string; p_inviter: string };
        Returns: {
          expires_at: string;
          invite_id: string;
          status: string;
          token: string;
        }[];
      };
      device_gate_add_device: {
        Args: {
          p_counter: number;
          p_credential_id: string;
          p_invite_hash?: string;
          p_name: string;
          p_public_key: string;
          p_transports: string[];
        };
        Returns: string;
      };
      device_gate_create_invite: {
        Args: {
          p_created_by: string;
          p_token_hash: string;
          p_ttl_seconds: number;
        };
        Returns: string;
      };
      device_gate_credential: {
        Args: { p_credential_id: string };
        Returns: {
          counter: number;
          device_id: string;
          public_key: string;
          transports: string[];
        }[];
      };
      device_gate_device_active: {
        Args: { p_device_id: string };
        Returns: boolean;
      };
      device_gate_invite_open: {
        Args: { p_token_hash: string };
        Returns: boolean;
      };
      device_gate_list_devices: {
        Args: never;
        Returns: {
          created_at: string;
          id: string;
          last_used_at: string;
          name: string;
          revoked_at: string;
        }[];
      };
      device_gate_record_use: {
        Args: { p_counter: number; p_device_id: string };
        Returns: boolean;
      };
      device_gate_revoke_device: {
        Args: { p_device_id: string };
        Returns: boolean;
      };
      due_access_reminders: {
        Args: never;
        Returns: {
          contract_ref: string;
          ends_at: string;
          founder_email: string;
          grant_id: string;
          grant_kind: string;
          reminder: string;
          workspace_name: string;
        }[];
      };
      due_account_deletion_mail: {
        Args: never;
        Returns: {
          delete_after: string;
          email: string;
          id: string;
          kind: string;
          profile_id: string;
        }[];
      };
      duplicate_case_study: {
        Args: { source_case_study: string };
        Returns: string;
      };
      duplicate_item: { Args: { source_item: string }; Returns: string };
      end_my_session: { Args: { p_session_id: string }; Returns: string };
      end_session: { Args: { target: string }; Returns: string };
      enqueue_assignment_reminders: {
        Args: never;
        Returns: {
          closing_soon: number;
          opened: number;
        }[];
      };
      expired_open_attempts: {
        Args: {
          max_rows?: number;
          target_assignment?: string;
          target_student?: string;
        };
        Returns: {
          answers: Json;
          assignment_id: string;
          attempt_id: string;
          item_set: Json;
          revision: number;
          student_id: string;
        }[];
      };
      extend_item_timer: { Args: { target: string }; Returns: undefined };
      extend_program: {
        Args: { p_ends: string; p_founder_email: string };
        Returns: {
          expires_at: string;
          status: string;
        }[];
      };
      fail_assignment_reminder: {
        Args: { error_kind: string; retry_in_seconds?: number; target: string };
        Returns: string;
      };
      fill_review_from_assignments: {
        Args: { student: string };
        Returns: number;
      };
      grant_program: {
        Args: {
          p_band: string;
          p_contract_ref: string;
          p_created_by: string;
          p_ends: string;
          p_founder_email: string;
          p_note: string;
          p_starts: string;
          p_teacher_cap: number;
        };
        Returns: {
          expires_at: string;
          grant_id: string;
          status: string;
        }[];
      };
      grant_program_trial: {
        Args: {
          p_band: string;
          p_created_by: string;
          p_founder_email: string;
          p_note: string;
          p_teacher_cap: number;
        };
        Returns: {
          expires_at: string;
          grant_id: string;
          status: string;
        }[];
      };
      grant_semester: {
        Args: {
          p_checkout_session_id: string;
          p_code_id: string;
          p_org: string;
        };
        Returns: string;
      };
      hit_rate_limit: {
        Args: {
          bucket_name: string;
          key_digest: string;
          max_hits: number;
          window_seconds: number;
        };
        Returns: boolean;
      };
      import_ai_batch: {
        Args: { p_batch: string; p_entries: Json };
        Returns: Json;
      };
      import_bank_content: {
        Args: {
          new_case_study: Json;
          new_items: Json;
          target_bank: string;
          target_folder?: string;
        };
        Returns: Json;
      };
      import_sample_bank: {
        Args: { new_case_study: Json; new_items: Json; target_bank: string };
        Returns: Json;
      };
      is_email_suppressed: { Args: { p_email: string }; Returns: boolean };
      is_platform_owner: { Args: { p_profile: string }; Returns: boolean };
      issue_beta_pass: {
        Args: {
          p_created_by: string;
          p_email: string;
          p_note: string;
          p_token_hash: string;
        };
        Returns: {
          expires_at: string;
          pass_id: string;
          status: string;
        }[];
      };
      issue_offer_code: {
        Args: {
          p_code_hash: string;
          p_created_by: string;
          p_email: string;
          p_note: string;
          p_offer: string;
        };
        Returns: {
          code_id: string;
          expires_at: string;
          status: string;
        }[];
      };
      join_class: { Args: { token: string }; Returns: string };
      join_class_by_code: { Args: { p_code: string }; Returns: string };
      join_session: {
        Args: {
          chosen_name: string;
          joining_profile?: string;
          target_session: string;
        };
        Returns: {
          participant_id: string;
          rejoin_secret: string;
        }[];
      };
      list_bank_items: {
        Args: {
          in_folder?: string;
          item_status?: Database["public"]["Enums"]["content_status"];
          item_type?: string;
          page_offset?: number;
          page_size?: number;
          search?: string;
          target_bank: string;
          unfiled_only?: boolean;
          with_step?: number;
          with_tags?: string[];
        };
        Returns: {
          cjmm_step: number;
          id: string;
          max_points: Json;
          rationale_match: boolean;
          status: Database["public"]["Enums"]["content_status"];
          stem: Json;
          stem_match: string;
          tags: string[];
          text_match: string;
          total_count: number;
          type: string;
          updated_at: string;
        }[];
      };
      list_beta_passes: {
        Args: never;
        Returns: {
          created_at: string;
          created_by: string;
          email: string;
          expires_at: string;
          grant_active: boolean;
          id: string;
          note: string;
          redeemed_at: string;
          redeemed_by: string;
          redeemed_org: string;
          revoked_at: string;
          state: string;
          workspace_name: string;
        }[];
      };
      list_my_sessions: {
        Args: never;
        Returns: {
          created_at: string;
          id: string;
          refreshed_at: string;
          user_agent: string;
        }[];
      };
      list_offer_codes: {
        Args: never;
        Returns: {
          checkout_session_id: string;
          created_at: string;
          created_by: string;
          email: string;
          expires_at: string;
          grant_active: boolean;
          id: string;
          note: string;
          offer: string;
          revoked_at: string;
          state: string;
          used_at: string;
          used_by: string;
          used_org: string;
          workspace_name: string;
        }[];
      };
      list_program_grants: {
        Args: never;
        Returns: {
          contract_ref: string;
          created_at: string;
          expires_at: string;
          founder_email: string;
          granted_by: string;
          id: string;
          kind: string;
          note: string;
          org_id: string;
          revoked_at: string;
          starts_on: string;
          state: string;
          teacher_cap: number;
          workspace_name: string;
        }[];
      };
      list_quiz_entries: {
        Args: { target_bank: string };
        Returns: {
          id: string;
          kind: string;
          quiz_position: number;
          status: Database["public"]["Enums"]["content_status"];
          stem: Json;
          title: string;
          type: string;
        }[];
      };
      log_email_send: {
        Args: {
          p_caused_by?: string;
          p_kind: string;
          p_profile_id?: string;
          p_recipient_email: string;
        };
        Returns: {
          id: string;
          status: string;
        }[];
      };
      log_optional_email_send: {
        Args: {
          p_category: string;
          p_caused_by?: string;
          p_kind: string;
          p_profile_id?: string;
          p_recipient_email: string;
        };
        Returns: {
          id: string;
          status: string;
        }[];
      };
      mark_onboarded: { Args: never; Returns: string };
      may_start_trial: {
        Args: { p_org: string; p_profile: string };
        Returns: boolean;
      };
      missed_practice_run: {
        Args: { student: string; target_run: string };
        Returns: {
          bank_id: string;
          run_id: string;
          seed: string;
          source_id: string;
          source_kind: string;
          title: string;
        }[];
      };
      move_to_folder: {
        Args: {
          case_study_ids: string[];
          item_ids: string[];
          target_bank: string;
          target_folder?: string;
        };
        Returns: Json;
      };
      move_to_quiz: {
        Args: {
          case_study_ids: string[];
          item_ids: string[];
          source_bank: string;
          target_bank: string;
        };
        Returns: Json;
      };
      my_assignment_history: {
        Args: never;
        Returns: {
          assignment_id: string;
          attempt_id: string;
          attempt_number: number;
          class_id: string;
          closes_at: string;
          max_attempts: number;
          max_score: number;
          score: number;
          submitted_at: string;
          title: string;
        }[];
      };
      my_assignment_result: {
        Args: { target_assignment: string };
        Returns: {
          assignment_id: string;
          attempt_id: string;
          attempt_number: number;
          auto_submitted: boolean;
          closes_at: string;
          item_set: Json;
          marks: Json;
          max_attempts: number;
          max_score: number;
          patient_record: Json;
          score: number;
          started_at: string;
          submitted_at: string;
          title: string;
        }[];
      };
      my_classes: {
        Args: never;
        Returns: {
          class_id: string;
          class_name: string;
          joined_at: string;
          time_zone: string;
          workspace_name: string;
          workspace_number: number;
        }[];
      };
      my_live_result: {
        Args: { target_session: string };
        Returns: {
          case_study_records: Json;
          class_id: string;
          class_name: string;
          closed_at: string;
          patient_record: Json;
          questions: Json;
          session_id: string;
          title: string;
        }[];
      };
      my_live_results: {
        Args: never;
        Returns: {
          answered: number;
          class_id: string;
          class_name: string;
          closed_at: string;
          marks: Json;
          points: number;
          possible: number;
          question_count: number;
          session_id: string;
          title: string;
        }[];
      };
      my_live_step_marks: {
        Args: never;
        Returns: {
          cjmm_step: number;
          max_points: number;
          points: number;
        }[];
      };
      my_practice_banks: {
        Args: never;
        Returns: {
          answered: number;
          bank_id: string;
          bank_name: string;
          item_count: number;
          workspace_name: string;
        }[];
      };
      my_practice_step_marks: {
        Args: never;
        Returns: {
          cjmm_step: number;
          max_points: number;
          points: number;
        }[];
      };
      my_review_due: {
        Args: never;
        Returns: {
          due: number;
          next_due_at: string;
        }[];
      };
      my_step_marks: {
        Args: never;
        Returns: {
          assignment_id: string;
          attempt_number: number;
          marks: Json;
          max_score: number;
          score: number;
          submitted_at: string;
        }[];
      };
      open_practice_run: {
        Args: { fresh: boolean; student: string; target_bank: string };
        Returns: {
          bank_id: string;
          bank_name: string;
          run_id: string;
          seed: string;
          started_at: string;
        }[];
      };
      open_session_view: {
        Args: {
          presented_secret: string;
          target_participant: string;
          target_session: string;
        };
        Returns: {
          refusal: string;
          server_now: string;
          session_ends_at: string;
          session_items: Json;
          session_mode: Database["public"]["Enums"]["session_mode"];
          session_participants: number;
          session_position: number;
          session_remaining_ms: number;
          session_reveal: boolean;
          session_status: Database["public"]["Enums"]["session_status"];
          session_timer_seconds: number;
          view_answers: Json;
          view_items: Json;
        }[];
      };
      org_invite_move_preview: {
        Args: { p_user: string; token: string };
        Returns: {
          bank_count: number;
          class_count: number;
          leaving_workspace: string;
          leaving_workspace_id: string;
          status: string;
        }[];
      };
      org_members: {
        Args: never;
        Returns: {
          display_name: string;
          email: string;
          joined_at: string;
          profile_id: string;
          role: Database["public"]["Enums"]["org_role"];
        }[];
      };
      owner_add_person: {
        Args: {
          p_destination: string;
          p_email: string;
          p_name: string;
          p_owner: string;
          p_reason?: string;
        };
        Returns: {
          org_id: string;
          outcome: string;
          profile_id: string;
        }[];
      };
      owner_clear_suppression: {
        Args: { p_email: string; p_owner: string };
        Returns: string;
      };
      owner_digest_recipients: {
        Args: never;
        Returns: {
          email: string;
          profile_id: string;
        }[];
      };
      owner_digest_rows: {
        Args: { p_since: string };
        Returns: {
          at: string;
          detail: string;
          label: string;
          org_id: string;
          profile_id: string;
          section: string;
          total: number;
        }[];
      };
      owner_extend_program: {
        Args: { p_ends: string; p_founder_email: string; p_owner: string };
        Returns: {
          expires_at: string;
          outcome: string;
        }[];
      };
      owner_give_access: {
        Args: {
          p_ends?: string;
          p_kind: string;
          p_org: string;
          p_owner: string;
          p_reason: string;
        };
        Returns: {
          expires_at: string;
          grant_id: string;
          outcome: string;
        }[];
      };
      owner_give_program: {
        Args: {
          p_band: string;
          p_contract_ref?: string;
          p_ends?: string;
          p_founder_email: string;
          p_kind: string;
          p_owner: string;
          p_reason?: string;
          p_starts?: string;
          p_teacher_cap?: number;
        };
        Returns: {
          expires_at: string;
          grant_id: string;
          outcome: string;
        }[];
      };
      owner_list_free_access: {
        Args: { p_owner: string };
        Returns: {
          contract_ref: string;
          created_at: string;
          expires_at: string;
          founder_email: string;
          founder_profile_id: string;
          grant_id: string;
          granted_by: string;
          kind: string;
          org_id: string;
          reason: string;
          teacher_cap: number;
          workspace_name: string;
        }[];
      };
      owner_list_people: {
        Args: {
          p_limit?: number;
          p_offset?: number;
          p_owner: string;
          p_search?: string;
        };
        Returns: {
          access_ends_at: string;
          access_plan: string;
          access_source: string;
          access_status: string;
          created_at: string;
          display_name: string;
          email: string;
          email_confirmed: boolean;
          is_founder: boolean;
          last_email_at: string;
          last_email_kind: string;
          last_email_status: string;
          last_sign_in_at: string;
          org_id: string;
          org_name: string;
          org_shared: boolean;
          profile_id: string;
          role: string;
          total_count: number;
        }[];
      };
      owner_person_history: {
        Args: { p_owner: string; p_profile: string };
        Returns: {
          action: string;
          actor_kind: string;
          actor_profile_id: string;
          at: string;
          detail: Json;
          source: string;
          status: string;
        }[];
      };
      owner_remove_from_shared_workspace: {
        Args: { p_owner: string; p_profile: string };
        Returns: {
          org_id: string;
          outcome: string;
        }[];
      };
      owner_revoke_access: {
        Args: { p_grant_id: string; p_owner: string; p_reason?: string };
        Returns: {
          founder_profile_id: string;
          kind: string;
          org_id: string;
          outcome: string;
        }[];
      };
      owner_revoke_program: {
        Args: { p_founder_email: string; p_owner: string; p_reason?: string };
        Returns: {
          grants_revoked: number;
          outcome: string;
        }[];
      };
      owner_set_role: {
        Args: { p_owner: string; p_profile: string; p_role: string };
        Returns: string;
      };
      participant_link: {
        Args: {
          account: string;
          presented_secret: string;
          target_participant: string;
          target_session: string;
        };
        Returns: {
          account_is_member: boolean;
          linked_profile: string;
        }[];
      };
      place_case_study_step: {
        Args: { step_item: string; step_position: number; target: string };
        Returns: undefined;
      };
      practice_exposure: {
        Args: { source_bank?: string; source_case_study?: string };
        Returns: {
          class_id: string;
          class_name: string;
          exposed_items: number;
        }[];
      };
      practice_run_item_content: {
        Args: { student: string; target_items: string[]; target_run: string };
        Returns: {
          answer_key: Json;
          cjmm_step: number;
          content: Json;
          item_id: string;
          rationale: Json;
          scoring: Json;
          tags: string[];
          type: string;
          version: number;
        }[];
      };
      practice_run_items: {
        Args: { student: string; target_run: string };
        Returns: {
          answered: boolean;
          case_study_id: string;
          item_id: string;
          ordinal: number;
          step: number;
        }[];
      };
      program_workspace: {
        Args: { p_founder_email: string };
        Returns: {
          cancel_at_period_end: boolean;
          livemode: boolean;
          org_id: string;
          subscription_counts: boolean;
          subscription_id: string;
          subscription_status: string;
          workspace_name: string;
        }[];
      };
      question_answers: {
        Args: { target_item: string };
        Returns: {
          answerer: string;
          item_id: string;
          max_points: number;
          points: number;
          response: Json;
          reveal: Json;
          use_id: string;
          use_kind: string;
          used_at: string;
        }[];
      };
      quiz_question_marks: {
        Args: {
          after_answerer?: string;
          after_item_id?: string;
          after_use_id?: string;
          after_use_kind?: string;
          page_size?: number;
          target_bank: string;
        };
        Returns: {
          answerer: string;
          item_id: string;
          max_points: number;
          points: number;
          scored_key: Json;
          use_id: string;
          use_kind: string;
          used_at: string;
        }[];
      };
      record_access_reminder: {
        Args: {
          p_ends_at: string;
          p_grant_id: string;
          p_message_id?: string;
          p_reminder: string;
        };
        Returns: boolean;
      };
      record_account_deletion_mail: {
        Args: { p_id: string; p_log_id?: string };
        Returns: boolean;
      };
      record_attempt_submission: {
        Args: {
          automatic?: boolean;
          expected_revision: number;
          marks: Json;
          possible: number;
          student: string;
          target_attempt: string;
          total: number;
        };
        Returns: {
          refusal: string;
          submitted_at: string;
        }[];
      };
      record_audit_event: {
        Args: {
          p_action: string;
          p_actor: string;
          p_actor_kind: string;
          p_detail?: Json;
          p_subject_org?: string;
          p_subject_profile?: string;
        };
        Returns: number;
      };
      record_email_send: {
        Args: { p_error_kind?: string; p_id: string; p_resend_id?: string };
        Returns: string;
      };
      record_practice_response: {
        Args: {
          answer: Json;
          earned: number;
          marks: Json;
          possible: number;
          student: string;
          target_item: string;
          target_run: string;
        };
        Returns: string;
      };
      record_session_response: {
        Args: {
          answer: Json;
          at_position: number;
          earned: number;
          marks: Json;
          participant: string;
          possible: number;
          row_groups?: Json;
          scored_reveal?: Json;
          scoring_model: string;
          target_item: string;
          target_session: string;
        };
        Returns: {
          refusal: string;
          submitted_at: string;
        }[];
      };
      record_trial_use: {
        Args: { p_org: string; p_profile: string; p_subscription: string };
        Returns: undefined;
      };
      redeem_beta_pass: {
        Args: { p_token: string; p_user: string };
        Returns: undefined;
      };
      refresh_participant_count: {
        Args: { present: number; target: string };
        Returns: undefined;
      };
      register_instructor: {
        Args: { p_user: string; p_workspace: string };
        Returns: string;
      };
      release_assignment_reminders: {
        Args: { retry_in_seconds?: number; targets: string[] };
        Returns: number;
      };
      remove_org_member: { Args: { p_member: string }; Returns: string };
      reorder_case_study_steps: {
        Args: { item_ids: string[]; target: string };
        Returns: undefined;
      };
      reorder_quiz: {
        Args: { entry_ids: string[]; target_bank: string };
        Returns: undefined;
      };
      request_account_deletion: {
        Args: { p_close_workspace?: boolean; p_successor?: string };
        Returns: {
          delete_after: string;
          outcome: string;
        }[];
      };
      reserve_ai_usage: {
        Args: {
          p_batch?: string;
          p_cost_usd: number;
          p_kind?: string;
          p_org: string;
          p_pages: number;
        };
        Returns: {
          allowed: boolean;
          reason: string;
          remaining_pages: number;
          remaining_usd: number;
          reservation_id: string;
        }[];
      };
      resolve_class_invite: {
        Args: { client_key?: string; token: string };
        Returns: {
          class_id: string;
          class_name: string;
        }[];
      };
      resolve_org_invite: {
        Args: { client_key?: string; token: string };
        Returns: {
          expires_at: string;
          invited_email: string;
          inviter_email: string;
          inviter_name: string;
          state: string;
          workspace_name: string;
        }[];
      };
      resolve_session_code: {
        Args: { client_key?: string; session_code: string };
        Returns: {
          session_id: string;
          session_mode: Database["public"]["Enums"]["session_mode"];
          session_status: Database["public"]["Enums"]["session_status"];
          session_title: string;
        }[];
      };
      restore_case_study: { Args: { target: string }; Returns: undefined };
      restore_item: { Args: { target: string }; Returns: undefined };
      resume_participant: {
        Args: {
          presented_secret: string;
          target_participant: string;
          target_session: string;
        };
        Returns: {
          participant_id: string;
          participant_joined_at: string;
          participant_name: string;
          session_mode: Database["public"]["Enums"]["session_mode"];
          session_status: Database["public"]["Enums"]["session_status"];
          session_title: string;
        }[];
      };
      review_due_items: {
        Args: { student: string };
        Returns: {
          due_at: string;
          gap_days: number;
          item_id: string;
          org_id: string;
        }[];
      };
      revoke_beta_pass: {
        Args: { p_email: string };
        Returns: {
          grants_revoked: number;
          passes_revoked: number;
        }[];
      };
      revoke_offer_code: {
        Args: { p_code_hash: string; p_id: string };
        Returns: {
          revoked: number;
        }[];
      };
      revoke_org_invite: { Args: { p_invite: string }; Returns: string };
      revoke_program: {
        Args: { p_founder_email: string };
        Returns: {
          grants_revoked: number;
          status: string;
        }[];
      };
      rotate_class_invite: { Args: { target_class: string }; Returns: string };
      save_attempt_response: {
        Args: { answer: Json; target_attempt: string; target_item: string };
        Returns: {
          refusal: string;
          saved_at: string;
        }[];
      };
      server_clock: { Args: never; Returns: string };
      set_email_preference: {
        Args: { p_category: string; p_enabled: boolean; p_profile_id: string };
        Returns: undefined;
      };
      set_email_status: {
        Args: { p_error_kind?: string; p_resend_id: string; p_status: string };
        Returns: string;
      };
      settle_ai_usage: {
        Args: {
          p_cost_usd: number;
          p_input_tokens: number;
          p_output_tokens: number;
          p_pages: number;
          p_reservation: string;
        };
        Returns: boolean;
      };
      start_assignment_attempt: {
        Args: { target_assignment: string };
        Returns: {
          attempt_id: string;
          refusal: string;
        }[];
      };
      start_case_study_step: {
        Args: { step_position: number; step_type: string; target: string };
        Returns: string;
      };
      start_missed_practice_from_assignment: {
        Args: {
          best_attempt?: string;
          student: string;
          target_assignment: string;
          target_items: string[];
        };
        Returns: {
          outcome: string;
          run_id: string;
        }[];
      };
      start_missed_practice_from_run: {
        Args: { source: string; student: string; target_items: string[] };
        Returns: {
          outcome: string;
          run_id: string;
        }[];
      };
      start_review_run: {
        Args: { student: string; target_items: string[] };
        Returns: {
          outcome: string;
          run_id: string;
        }[];
      };
      start_session: {
        Args: {
          item_timer_seconds?: number;
          paced?: Database["public"]["Enums"]["session_mode"];
          source_bank?: string;
          source_case_study?: string;
          target_class?: string;
        };
        Returns: string;
      };
      stop_item_timer: { Args: { target: string }; Returns: undefined };
      sweep_abandoned_workspaces: {
        Args: { p_delete?: boolean; p_limit?: number };
        Returns: {
          org_id: string;
          outcome: string;
          reason: string;
          rule: string;
        }[];
      };
      take_rate_limit: { Args: { action_name: string }; Returns: boolean };
      turn_folder_into_quiz: { Args: { target_folder: string }; Returns: Json };
      workspace_access: {
        Args: never;
        Returns: {
          cancel_at_period_end: boolean;
          current_period_end: string;
          grant_ends_at: string;
          grant_kind: string;
          has_access: boolean;
          is_founder: boolean;
          plan: string;
          source: string;
          status: string;
          teacher_cap: number;
          trial_end: string;
        }[];
      };
    };
    Enums: {
      content_status: "draft" | "published" | "archived";
      org_role: "instructor" | "student" | "admin";
      session_mode: "instructor_paced" | "student_paced";
      session_status: "lobby" | "running" | "paused" | "ended";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      content_status: ["draft", "published", "archived"],
      org_role: ["instructor", "student", "admin"],
      session_mode: ["instructor_paced", "student_paced"],
      session_status: ["lobby", "running", "paused", "ended"],
    },
  },
} as const;
