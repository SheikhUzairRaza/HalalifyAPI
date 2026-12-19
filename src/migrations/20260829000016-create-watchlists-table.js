/**
 * Migration: Create watchlists Table
 */
export default {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      'watchlists',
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
          references: {
            model: 'users',
            key: 'id',
          },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        stock_id: {
          type: Sequelize.UUID,
          allowNull: false,
          references: {
            model: 'stocks',
            key: 'id',
          },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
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
          watchlists_user_id_stock_id_unique: {
            fields: ['user_id', 'stock_id'],
          },
        },
      }
    );

    await queryInterface
      .addIndex('watchlists', ['user_id', 'stock_id'], {
        unique: true,
        name: 'watchlists_user_id_stock_id_unique',
      })
      .catch(() => {});

    await queryInterface
      .addIndex('watchlists', ['user_id', 'created_at'], {
        name: 'watchlists_user_id_created_at_idx',
      })
      .catch(() => {});
  },

  async down(queryInterface) {
    await queryInterface.dropTable('watchlists');
  },
};
