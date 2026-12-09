/**
 * Migration: Create spy_bars table
 * Stores verified after-close SPY benchmark daily bars (Alpaca SIP, adjustment=all)
 * for deriving daily benchmark returns for HalalifyAI.
 */
export default {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('spy_bars', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      date: {
        type: Sequelize.DATEONLY,
        allowNull: false,
        unique: true,
      },
      adjusted_close: {
        type: Sequelize.DECIMAL(12, 4),
        allowNull: false,
      },
      volume: {
        type: Sequelize.BIGINT,
        allowNull: true,
        defaultValue: 0,
      },
      verified_at: {
        type: Sequelize.DATE,
        allowNull: false,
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
  },

  async down(queryInterface) {
    await queryInterface.dropTable('spy_bars');
  },
};
