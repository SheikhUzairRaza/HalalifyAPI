/**
 * Migration: Create Compliance History Snapshots, Change Tracking, Alert Settings & Alerts Tables
 */
export default {
  async up(queryInterface, Sequelize) {
    // 1. Append-only historical compliance snapshots (never overwritten)
    await queryInterface.createTable('compliance_snapshots', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      run_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      stock_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'stocks', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      strictness_mode: {
        type: Sequelize.ENUM('standard', 'strict'),
        allowNull: false,
        defaultValue: 'standard',
      },
      verdict: {
        type: Sequelize.ENUM('compliant', 'non_compliant', 'insufficient_data'),
        allowNull: false,
      },
      checks_json: {
        type: Sequelize.JSON,
        allowNull: false,
      },
      debt_to_assets: {
        type: Sequelize.DECIMAL(8, 4),
        allowNull: true,
      },
      debt_limit: {
        type: Sequelize.DECIMAL(8, 4),
        allowNull: true,
      },
      sector_used: {
        type: Sequelize.STRING(100),
        allowNull: true,
      },
      reason: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      financial_data_date: {
        type: Sequelize.DATEONLY,
        allowNull: true,
      },
      checked_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface
      .addIndex('compliance_snapshots', ['stock_id', 'strictness_mode', 'checked_at'], {
        name: 'compliance_snapshots_stock_mode_checked_idx',
      })
      .catch(() => {});

    await queryInterface
      .addIndex('compliance_snapshots', ['run_id'], {
        name: 'compliance_snapshots_run_id_idx',
      })
      .catch(() => {});

    // 2. Detected compliance changes & "Close to the limit" warnings
    await queryInterface.createTable('compliance_changes', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      run_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      stock_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'stocks', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      strictness_mode: {
        type: Sequelize.ENUM('standard', 'strict'),
        allowNull: false,
        defaultValue: 'standard',
      },
      previous_snapshot_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'compliance_snapshots', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      current_snapshot_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'compliance_snapshots', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      change_type: {
        type: Sequelize.ENUM('verdict_change', 'close_to_limit', 'data_unavailable'),
        allowNull: false,
      },
      severity: {
        type: Sequelize.ENUM('failed', 'warning', 'compliant', 'data_unavailable'),
        allowNull: false,
      },
      previous_verdict: {
        type: Sequelize.ENUM('compliant', 'non_compliant', 'insufficient_data'),
        allowNull: true,
      },
      current_verdict: {
        type: Sequelize.ENUM('compliant', 'non_compliant', 'insufficient_data'),
        allowNull: false,
      },
      check_key: {
        type: Sequelize.STRING(64),
        allowNull: true,
      },
      previous_value: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      current_value: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      limit_value: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      headline: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      detail_text: {
        type: Sequelize.STRING(500),
        allowNull: false,
      },
      factual_summary: {
        type: Sequelize.STRING(500),
        allowNull: false,
      },
      financial_data_date: {
        type: Sequelize.DATEONLY,
        allowNull: true,
      },
      detected_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface
      .addIndex('compliance_changes', ['stock_id', 'strictness_mode', 'detected_at'], {
        name: 'compliance_changes_stock_mode_detected_idx',
      })
      .catch(() => {});

    await queryInterface
      .addIndex('compliance_changes', ['run_id'], {
        name: 'compliance_changes_run_id_idx',
      })
      .catch(() => {});

    // 3. Per-user compliance alert preferences (email OFF by default)
    await queryInterface.createTable('user_alert_settings', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        unique: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      in_app_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      email_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      warnings_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
      },
    });

    // 4. Per-user compliance alerts (strictly unique per user + stock + change)
    await queryInterface.createTable(
      'compliance_alerts',
      {
        id: {
          type: Sequelize.UUID,
          defaultValue: Sequelize.UUIDV4,
          primaryKey: true,
          allowNull: false,
        },
        user_id: {
          type: Sequelize.UUID,
          allowNull: false,
          references: { model: 'users', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        stock_id: {
          type: Sequelize.UUID,
          allowNull: false,
          references: { model: 'stocks', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        change_id: {
          type: Sequelize.UUID,
          allowNull: false,
          references: { model: 'compliance_changes', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        is_read: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
        read_at: {
          type: Sequelize.DATE,
          allowNull: true,
        },
        emailed_at: {
          type: Sequelize.DATE,
          allowNull: true,
        },
        created_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
        },
        updated_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
        },
      },
      {
        uniqueKeys: {
          compliance_alerts_user_stock_change_unique: {
            fields: ['user_id', 'stock_id', 'change_id'],
          },
        },
      }
    );

    await queryInterface
      .addIndex('compliance_alerts', ['user_id', 'stock_id', 'change_id'], {
        unique: true,
        name: 'compliance_alerts_user_stock_change_unique',
      })
      .catch(() => {});

    await queryInterface
      .addIndex('compliance_alerts', ['user_id', 'is_read', 'created_at'], {
        name: 'compliance_alerts_user_read_created_idx',
      })
      .catch(() => {});
  },

  async down(queryInterface) {
    await queryInterface.dropTable('compliance_alerts');
    await queryInterface.dropTable('user_alert_settings');
    await queryInterface.dropTable('compliance_changes');
    await queryInterface.dropTable('compliance_snapshots');
  },
};
